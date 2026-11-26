use crate::error::AppError;

const MAX_LINE_BYTES: usize = 64 * 1024 * 1024;

pub struct JsonlDecoder {
    buffer: Vec<u8>,
    scan_offset: usize,
}

impl Default for JsonlDecoder {
    fn default() -> Self {
        Self::new()
    }
}

impl JsonlDecoder {
    pub fn new() -> Self {
        Self {
            buffer: Vec::with_capacity(8192),
            scan_offset: 0,
        }
    }

    pub fn push_chunk(&mut self, chunk: &[u8]) -> Result<Vec<String>, AppError> {
        if self.buffer.len() + chunk.len() > MAX_LINE_BYTES {
            self.buffer.clear();
            self.scan_offset = 0;
            return Err(AppError::Process(
                "JSONL line exceeded maximum allowed buffer size".to_string(),
            ));
        }
        self.buffer.extend_from_slice(chunk);

        let mut lines = Vec::new();
        let mut line_start = 0;
        let mut idx = self.scan_offset;
        while idx < self.buffer.len() {
            if self.buffer[idx] == b'\n' {
                let slice = &self.buffer[line_start..idx];
                let trimmed = slice.strip_suffix(b"\r").unwrap_or(slice);
                if !trimmed.is_empty() {
                    let text = String::from_utf8(trimmed.to_vec()).map_err(|e| {
                        AppError::Process(format!("Invalid UTF-8 in JSONL stream: {e}"))
                    })?;
                    lines.push(text);
                }
                line_start = idx + 1;
            }
            idx += 1;
        }
        if line_start > 0 {
            self.buffer.drain(..line_start);
        }
        self.scan_offset = self.buffer.len();
        Ok(lines)
    }

    pub fn finish(&mut self) -> Result<Option<String>, AppError> {
        self.scan_offset = 0;
        if self.buffer.is_empty() {
            return Ok(None);
        }
        let trailing = std::mem::take(&mut self.buffer);
        let trimmed = trailing.strip_suffix(b"\r").unwrap_or(&trailing);
        if trimmed.is_empty() {
            return Ok(None);
        }
        let text = String::from_utf8(trimmed.to_vec())
            .map_err(|e| AppError::Process(format!("Invalid UTF-8 at EOF: {e}")))?;
        Ok(Some(text))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_split_chunks_and_utf8() {
        let mut dec = JsonlDecoder::new();
        let part1 = "{\"id\":1,\"text\":\"hola ".as_bytes();
        let part2 = "🚀\"}\n{\"id\":2}\r\n".as_bytes();
        assert!(dec.push_chunk(part1).expect("chunk 1").is_empty());
        let lines = dec.push_chunk(part2).expect("chunk 2");
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0], "{\"id\":1,\"text\":\"hola 🚀\"}");
        assert_eq!(lines[1], "{\"id\":2}");
        assert!(dec.finish().expect("finish").is_none());
    }

    #[test]
    fn handles_trailing_line_on_eof() {
        let mut dec = JsonlDecoder::new();
        assert!(
            dec.push_chunk(b"{\"partial\":true}")
                .expect("chunk")
                .is_empty()
        );
        let last = dec.finish().expect("finish");
        assert_eq!(last.as_deref(), Some("{\"partial\":true}"));
    }

    #[test]
    fn handles_large_lines_incrementally() {
        let mut dec = JsonlDecoder::new();
        let prefix = b"{\"data\":\"";
        assert!(dec.push_chunk(prefix).expect("prefix").is_empty());
        let chunk = vec![b'x'; 50_000];
        for _ in 0..10 {
            assert!(dec.push_chunk(&chunk).expect("mid").is_empty());
        }
        let lines = dec.push_chunk(b"\"}\n").expect("end");
        assert_eq!(lines.len(), 1);
        assert!(lines[0].len() > 500_000);
    }
}
