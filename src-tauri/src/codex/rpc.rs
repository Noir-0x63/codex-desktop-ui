use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::{Mutex, oneshot};

use crate::error::AppError;

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(untagged)]
pub enum RpcId {
    Int(i64),
    Str(String),
}

impl std::fmt::Display for RpcId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Int(n) => write!(f, "{n}"),
            Self::Str(s) => write!(f, "{s}"),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct OutgoingRequest {
    pub id: RpcId,
    pub method: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub params: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OutgoingNotification {
    pub method: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub params: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OutgoingResponse {
    pub id: RpcId,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<RpcErrorObject>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RpcErrorObject {
    pub code: i64,
    pub message: String,
    #[serde(default)]
    pub data: Option<Value>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RawIncomingEnvelope {
    pub id: Option<RpcId>,
    pub method: Option<String>,
    pub params: Option<Value>,
    pub result: Option<Value>,
    pub error: Option<RpcErrorObject>,
}

#[derive(Debug)]
pub enum IncomingMessage {
    Response {
        id: RpcId,
        result: Result<Value, RpcErrorObject>,
    },
    ServerRequest {
        id: RpcId,
        method: String,
        params: Value,
    },
    Notification {
        method: String,
        params: Value,
    },
}

pub fn parse_incoming_line(line: &str) -> Result<IncomingMessage, AppError> {
    let env: RawIncomingEnvelope = serde_json::from_str(line)?;
    match (env.id, env.method) {
        (Some(id), Some(method)) => Ok(IncomingMessage::ServerRequest {
            id,
            method,
            params: env.params.unwrap_or(Value::Null),
        }),
        (Some(id), None) => {
            if let Some(err) = env.error {
                Ok(IncomingMessage::Response {
                    id,
                    result: Err(err),
                })
            } else {
                Ok(IncomingMessage::Response {
                    id,
                    result: Ok(env.result.unwrap_or(Value::Null)),
                })
            }
        }
        (None, Some(method)) => Ok(IncomingMessage::Notification {
            method,
            params: env.params.unwrap_or(Value::Null),
        }),
        (None, None) => Err(AppError::Process(
            "Malformed JSON-RPC message without id or method".to_string(),
        )),
    }
}

pub struct RpcCorrelation {
    next_id: AtomicI64,
    pending: Mutex<HashMap<RpcId, oneshot::Sender<Result<Value, RpcErrorObject>>>>,
}

impl Default for RpcCorrelation {
    fn default() -> Self {
        Self::new()
    }
}

impl RpcCorrelation {
    pub fn new() -> Self {
        Self {
            next_id: AtomicI64::new(1),
            pending: Mutex::new(HashMap::new()),
        }
    }

    pub async fn register(&self) -> (RpcId, oneshot::Receiver<Result<Value, RpcErrorObject>>) {
        let id = RpcId::Int(self.next_id.fetch_add(1, Ordering::Relaxed));
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id.clone(), tx);
        (id, rx)
    }

    pub async fn resolve(
        &self,
        id: &RpcId,
        result: Result<Value, RpcErrorObject>,
    ) -> Result<(), AppError> {
        let sender = self.pending.lock().await.remove(id);
        match sender {
            Some(tx) => {
                let _ = tx.send(result);
                Ok(())
            }
            None => Err(AppError::InvalidState(format!(
                "Received response for unknown or cancelled request id {id}"
            ))),
        }
    }

    pub async fn cancel(&self, id: &RpcId) {
        self.pending.lock().await.remove(id);
    }

    pub async fn cancel_all(&self, reason: &str) {
        let mut guard = self.pending.lock().await;
        for (_, tx) in guard.drain() {
            let _ = tx.send(Err(RpcErrorObject {
                code: -32000,
                message: reason.to_string(),
                data: None,
            }));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn correlates_and_rejects_unknown_ids() {
        let corr = RpcCorrelation::new();
        let (id, rx) = corr.register().await;
        corr.resolve(&id, Ok(serde_json::json!({"ok": true})))
            .await
            .expect("resolve known");
        let val = rx.await.expect("recv").expect("ok");
        assert_eq!(val["ok"], true);

        let err = corr
            .resolve(&RpcId::Int(9999), Ok(Value::Null))
            .await
            .expect_err("unknown id should fail");
        assert!(matches!(err, AppError::InvalidState(_)));
    }

    #[test]
    fn parses_request_response_and_notification() {
        let notif = parse_incoming_line(r#"{"method":"turn/started","params":{"threadId":"t1"}}"#)
            .expect("notif");
        assert!(matches!(notif, IncomingMessage::Notification { .. }));

        let req = parse_incoming_line(
            r#"{"id":"req-1","method":"item/commandExecution/requestApproval","params":{}}"#,
        )
        .expect("req");
        assert!(matches!(req, IncomingMessage::ServerRequest { .. }));

        let resp = parse_incoming_line(r#"{"id":1,"result":{"userAgent":"codex"}}"#).expect("resp");
        assert!(matches!(resp, IncomingMessage::Response { .. }));
    }
}
