//! Finds the token usage inside a streamed (server-sent events) answer
//! without changing the bytes passed to the app.

use aq_types::Usage;
use serde_json::Value;

/// Feed it the answer's bytes as they arrive; it remembers the last usage seen.
#[derive(Default)]
pub struct UsageScanner {
    pending: Vec<u8>,
    usage: Option<Usage>,
    finish_reason: Option<String>,
}

impl UsageScanner {
    pub fn feed(&mut self, chunk: &[u8]) {
        self.pending.extend_from_slice(chunk);
        while let Some(pos) = self.pending.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = self.pending.drain(..=pos).collect();
            self.read_line(&line);
        }
    }

    /// Call once the stream has ended, to read a last line with no newline.
    /// Returns the usage and why the answer ended, if the provider said.
    pub fn finish(mut self) -> (Option<Usage>, Option<String>) {
        let rest = std::mem::take(&mut self.pending);
        self.read_line(&rest);
        (self.usage, self.finish_reason)
    }

    fn read_line(&mut self, line: &[u8]) {
        let Ok(text) = std::str::from_utf8(line) else { return };
        let Some(data) = text.trim().strip_prefix("data:") else { return };
        let data = data.trim();
        if data.is_empty() || data == "[DONE]" {
            return;
        }
        if let Ok(chunk) = serde_json::from_str::<Value>(data) {
            if let Some(u) = chunk.get("usage").and_then(Usage::from_openai) {
                self.usage = Some(u);
            }
            if let Some(r) = finish_reason(&chunk) {
                self.finish_reason = Some(r);
            }
        }
    }
}

/// The first choice's `finish_reason`, if set (OpenAI format).
pub fn finish_reason(v: &Value) -> Option<String> {
    v.get("choices")?.get(0)?.get("finish_reason")?.as_str().map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    const STREAM: &str = concat!(
        "data: {\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}\n\n",
        "data: {\"choices\":[{\"delta\":{\"content\":\"lo\"},\"finish_reason\":\"length\"}]}\n\n",
        "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":38,\"completion_tokens\":18,",
        "\"completion_tokens_details\":{\"reasoning_tokens\":13}}}\n\n",
        "data: [DONE]\n\n"
    );

    #[test]
    fn finds_usage_in_one_piece() {
        let mut s = UsageScanner::default();
        s.feed(STREAM.as_bytes());
        let (u, reason) = s.finish();
        let u = u.unwrap();
        assert_eq!((u.input_tokens, u.output_tokens, u.reasoning_tokens), (38, 18, 13));
        assert_eq!(reason.as_deref(), Some("length"));
    }

    #[test]
    fn finds_usage_split_across_chunks() {
        // Network chunks can cut a line anywhere, even inside a UTF-8 character.
        let mut s = UsageScanner::default();
        for piece in STREAM.as_bytes().chunks(7) {
            s.feed(piece);
        }
        assert_eq!(s.finish().0.unwrap().input_tokens, 38);
    }

    #[test]
    fn no_usage_is_none() {
        let mut s = UsageScanner::default();
        s.feed(b"data: {\"choices\":[]}\n\ndata: [DONE]");
        assert!(s.finish().0.is_none());
    }
}
