//! Which conversation (or agent task) a call belongs to, so costs can be added
//! up per task. Apps resend the conversation with every call, so its first
//! question identifies it. Only a fingerprint leaves the proxy, never the text.

use aq_types::ConversationInfo;
use serde_json::Value;
use sha2::{Digest, Sha256};

/// `salt` keeps fingerprints of different customers apart.
pub fn find(body: &Value, salt: &str, app: &str, end_user: Option<&str>) -> Option<ConversationInfo> {
    let messages = body.get("messages")?.as_array()?;
    let first = messages.iter().find(|m| m["role"] == "user")?;
    let mut hash = Sha256::new();
    for part in [salt, app, end_user.unwrap_or_default(), &first["content"].to_string()] {
        hash.update(part);
        hash.update([0]);
    }
    let id = hash.finalize().iter().take(10).map(|b| format!("{b:02x}")).collect();
    // 0 for the first call, 1 for the second... Asking the same question again
    // starts at 0 again, which is how two such conversations are told apart.
    let step = messages.iter().filter(|m| m["role"] == "assistant").count() as u32;
    Some(ConversationInfo { id, step })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn calls_of_one_conversation_share_an_id() {
        let mut m = vec![json!({"role": "system", "content": "now 10:01"}), json!({"role": "user", "content": "hi"})];
        let a = find(&json!({"messages": m}), "s", "bot", Some("u1")).unwrap();
        // A system prompt with the time in it must not split the conversation.
        m[0] = json!({"role": "system", "content": "now 10:02"});
        m.extend([json!({"role": "assistant", "content": "hello"}), json!({"role": "user", "content": "more"})]);
        let b = find(&json!({"messages": m}), "s", "bot", Some("u1")).unwrap();
        assert_eq!((a.id.clone(), a.step, b.step), (b.id, 0, 1));
        for (salt, app, user) in [("x", "bot", Some("u1")), ("s", "other", Some("u1")), ("s", "bot", Some("u2"))] {
            assert_ne!(find(&json!({"messages": m}), salt, app, user).unwrap().id, a.id);
        }
    }

    #[test]
    fn calls_without_a_question_have_none() {
        for b in [json!({}), json!({"messages": []}), json!({"messages": [{"role": "system", "content": "x"}]})] {
            assert_eq!(find(&b, "s", "bot", None), None);
        }
    }
}
