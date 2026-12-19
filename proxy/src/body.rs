//! Reads the body of a call, as leniently as a provider would.
//!
//! The rules need it: the model to price, a switch to another model, the loop
//! guard. A call we cannot read would get past them, so it is refused. Two
//! slips that real apps make are put right instead.

use std::borrow::Cow;

use serde_json::Value;

/// The call, if it is a JSON object.
pub fn read(body: &[u8]) -> Option<Value> {
    // Some Windows tools put this mark in front.
    let body = body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body);
    let parsed = match serde_json::from_slice::<Value>(body) {
        Ok(v) => v,
        Err(_) => match mend(body) {
            Cow::Owned(mended) => serde_json::from_slice(&mended).ok()?,
            Cow::Borrowed(_) => return None,
        },
    };
    parsed.is_object().then_some(parsed)
}

/// Replaces half an emoji (`\ud83d` without its other half) by `\ufffd`, the
/// sign for an unreadable character. Apps that cut a text in the middle of an
/// emoji send these.
fn mend(body: &[u8]) -> Cow<'_, [u8]> {
    let unit = |at: usize| -> Option<u16> {
        let hex = body.get(at..at + 6).filter(|s| s.starts_with(b"\\u"))?;
        u16::from_str_radix(std::str::from_utf8(&hex[2..]).ok()?, 16).ok()
    };
    let (mut out, mut at) = (Vec::new(), 0);
    let mut mended = false;
    while at < body.len() {
        if body[at] != b'\\' {
            out.push(body[at]);
            at += 1;
            continue;
        }
        let len = match unit(at) {
            Some(0xD800..=0xDBFF) if matches!(unit(at + 6), Some(0xDC00..=0xDFFF)) => 12,
            Some(0xD800..=0xDFFF) => {
                out.extend_from_slice(b"\\ufffd");
                (mended, at) = (true, at + 6);
                continue;
            }
            Some(_) => 6,
            None => 2, // another escape, such as \\ or \n
        };
        let end = (at + len).min(body.len());
        out.extend_from_slice(&body[at..end]);
        at = end;
    }
    if mended { Cow::Owned(out) } else { Cow::Borrowed(body) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ordinary_calls_are_read_as_they_are() {
        assert_eq!(read(br#"{"model":"m","messages":[]}"#), Some(json!({"model": "m", "messages": []})));
        let emoji = br#"{"a":"\ud83d\ude00 \\ud83d \n"}"#;
        assert_eq!(read(emoji), Some(json!({"a": "😀 \\ud83d \n"})));
        assert!(matches!(mend(emoji), Cow::Borrowed(_)), "nothing to mend");
    }

    #[test]
    fn small_slips_are_put_right() {
        assert_eq!(read(br#"{"a":"cut \ud83d"}"#), Some(json!({"a": "cut \u{fffd}"})));
        assert_eq!(read(br#"{"a":"\ude00\ud83d\ud83d\ude00"}"#), Some(json!({"a": "\u{fffd}\u{fffd}😀"})));
        assert_eq!(read(b"\xef\xbb\xbf{\"model\":\"m\"}"), Some(json!({"model": "m"})));
    }

    #[test]
    fn what_we_cannot_read_is_refused() {
        let deep = [b"{\"x\":".as_slice(), &[b'['; 300], &[b']'; 300], b"}"].concat();
        let wide: Vec<u8> = r#"{"model":"m"}"#.encode_utf16().flat_map(u16::to_le_bytes).collect();
        for bad in [b"".as_slice(), b"hello", b"[1]", b"\"text\"", b"{\"a\":\"\\ud83", b"{\"a\":\"\\", &deep, &wide] {
            assert_eq!(read(bad), None, "{:?}", &bad[..bad.len().min(20)]);
        }
    }
}
