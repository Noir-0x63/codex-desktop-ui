use std::collections::HashMap;

use crate::domain::{ApprovalStatus, ProcessState, TurnState};
use crate::error::AppError;

pub fn can_transition_process(from: ProcessState, to: ProcessState) -> bool {
    if from == to {
        return true;
    }
    matches!(
        (from, to),
        (ProcessState::Stopped, ProcessState::Starting)
            | (ProcessState::Starting, ProcessState::Initializing)
            | (ProcessState::Starting, ProcessState::Failed)
            | (ProcessState::Starting, ProcessState::Stopped)
            | (ProcessState::Initializing, ProcessState::Ready)
            | (ProcessState::Initializing, ProcessState::Failed)
            | (ProcessState::Initializing, ProcessState::Stopped)
            | (ProcessState::Ready, ProcessState::Degraded)
            | (ProcessState::Ready, ProcessState::Restarting)
            | (ProcessState::Ready, ProcessState::Failed)
            | (ProcessState::Ready, ProcessState::Stopped)
            | (ProcessState::Degraded, ProcessState::Ready)
            | (ProcessState::Degraded, ProcessState::Restarting)
            | (ProcessState::Degraded, ProcessState::Failed)
            | (ProcessState::Degraded, ProcessState::Stopped)
            | (ProcessState::Restarting, ProcessState::Starting)
            | (ProcessState::Restarting, ProcessState::Failed)
            | (ProcessState::Restarting, ProcessState::Stopped)
            | (ProcessState::Failed, ProcessState::Starting)
            | (ProcessState::Failed, ProcessState::Restarting)
            | (ProcessState::Failed, ProcessState::Stopped)
    )
}

pub fn transition_process(from: ProcessState, to: ProcessState) -> Result<ProcessState, AppError> {
    if can_transition_process(from, to) {
        Ok(to)
    } else {
        Err(AppError::InvalidState(format!(
            "Illegal process transition from {from:?} to {to:?}"
        )))
    }
}

pub fn can_transition_turn(from: TurnState, to: TurnState) -> bool {
    if from == to {
        return true;
    }
    matches!(
        (from, to),
        (TurnState::Pending, TurnState::Running)
            | (TurnState::Pending, TurnState::Interrupted)
            | (TurnState::Pending, TurnState::Failed)
            | (TurnState::Running, TurnState::WaitingApproval)
            | (TurnState::Running, TurnState::Completed)
            | (TurnState::Running, TurnState::Interrupted)
            | (TurnState::Running, TurnState::Failed)
            | (TurnState::WaitingApproval, TurnState::Running)
            | (TurnState::WaitingApproval, TurnState::Interrupted)
            | (TurnState::WaitingApproval, TurnState::Failed)
            | (TurnState::WaitingApproval, TurnState::Completed)
    )
}

pub fn can_transition_approval(from: ApprovalStatus, to: ApprovalStatus) -> bool {
    from == ApprovalStatus::Pending && to != ApprovalStatus::Pending
}

#[derive(Default)]
pub struct StreamingAssembler {
    buffers: HashMap<String, String>,
    completed: HashMap<String, String>,
}

impl StreamingAssembler {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push_delta(&mut self, item_id: &str, delta: &str) -> &str {
        let entry = self.buffers.entry(item_id.to_string()).or_default();
        entry.push_str(delta);
        entry.as_str()
    }

    pub fn complete_item(&mut self, item_id: &str, authoritative_text: Option<&str>) -> String {
        let streamed = self.buffers.remove(item_id).unwrap_or_default();
        let final_text = match authoritative_text {
            Some(auth) if !auth.is_empty() => auth.to_string(),
            _ => streamed,
        };
        self.completed
            .insert(item_id.to_string(), final_text.clone());
        final_text
    }

    pub fn clear(&mut self) {
        self.buffers.clear();
        self.completed.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_process_transitions() {
        assert!(transition_process(ProcessState::Stopped, ProcessState::Starting).is_ok());
        assert!(transition_process(ProcessState::Stopped, ProcessState::Ready).is_err());
        assert!(transition_process(ProcessState::Ready, ProcessState::Restarting).is_ok());
    }

    #[test]
    fn enforces_turn_and_approval_transitions() {
        assert!(can_transition_turn(TurnState::Pending, TurnState::Running));
        assert!(can_transition_turn(
            TurnState::Running,
            TurnState::WaitingApproval
        ));
        assert!(!can_transition_turn(
            TurnState::Completed,
            TurnState::Running
        ));
        assert!(can_transition_approval(
            ApprovalStatus::Pending,
            ApprovalStatus::Approved
        ));
        assert!(!can_transition_approval(
            ApprovalStatus::Approved,
            ApprovalStatus::Declined
        ));
    }

    #[test]
    fn streaming_assembler_prefers_authoritative_completion() {
        let mut asm = StreamingAssembler::new();
        asm.push_delta("item-1", "Hello ");
        asm.push_delta("item-1", "world");
        let resolved = asm.complete_item("item-1", Some("Hello world!"));
        assert_eq!(resolved, "Hello world!");
    }
}
