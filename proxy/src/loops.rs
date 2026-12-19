//! Spots an agent stuck in a loop, from a single request.
//!
//! Agents resend the whole conversation with every call, so the repeats are
//! visible in it: the same tool, the same input and the same result, again and
//! again. Nothing is remembered between requests, so this works in Lambda too.
//! Only a fingerprint, the tool's name and a count ever leave the proxy.

use aq_types::LoopInfo;
use serde_json::Value;
use sha2::{Digest, Sha256};

/// Also find loops that go round 2 or 3 steps (search, read, search, read...).
const LONGEST_CYCLE: usize = 3;
const MAX_TOOL_NAME: usize = 80;

/// One turn of the agent: the tools it called together, with input and result.
#[derive(PartialEq)]
struct Step {
    tools: Vec<String>,
    print: String,
}

/// The steps since a person last spoke, or only the newest `most` of them.
/// Empty if the agent is not mid-task.
fn steps(messages: &[Value], most: usize) -> Vec<Step> {
    let role = |m: &Value| m.get("role").and_then(Value::as_str).unwrap_or_default().to_string();
    if messages.last().map(role).as_deref() != Some("tool") {
        return vec![];
    }
    // Something new from a person is not a loop, even if the agent does the same again.
    let from = messages.iter().rposition(|m| role(m) == "user").map_or(0, |i| i + 1);
    let turn = &messages[from..];
    let calls_tools = |m: &Value| m.get("tool_calls").and_then(Value::as_array).is_some_and(|c| !c.is_empty());
    let first = turn.iter().enumerate().rev().filter(|(_, m)| calls_tools(m)).take(most).last().map_or(0, |(i, _)| i);
    let turn = &turn[first..];
    let mut out = Vec::new();
    for (i, m) in turn.iter().enumerate() {
        let Some(calls) = m.get("tool_calls").and_then(Value::as_array).filter(|c| !c.is_empty()) else { continue };
        // Results follow their calls, before the agent's next message.
        let results: Vec<&Value> = turn[i + 1..].iter().take_while(|m| role(m) == "tool").collect();
        let mut parts: Vec<(String, String)> = calls
            .iter()
            .map(|c| {
                let name = c["function"]["name"].as_str().unwrap_or("tool").to_string();
                let raw = c["function"]["arguments"].as_str().unwrap_or_default();
                // Same input written with other spacing or key order is the same input.
                let input = serde_json::from_str::<Value>(raw).map_or_else(
                    |_| raw.to_string(),
                    |mut v| {
                        v.sort_all_objects();
                        v.to_string()
                    },
                );
                let result = results.iter().find(|r| r["tool_call_id"] == c["id"]).map(|r| r["content"].to_string());
                let print = serde_json::json!([name, input, result]).to_string();
                (name, print)
            })
            .collect();
        parts.sort();
        let (tools, prints): (Vec<_>, Vec<_>) = parts.into_iter().unzip();
        out.push(Step { tools, print: prints.join("\n") });
    }
    out
}

/// How many times the last `len` steps were done in a row.
fn times_round(steps: &[Step], len: usize) -> usize {
    if steps.len() < len {
        return 0;
    }
    let last = &steps[steps.len() - len..];
    steps.rchunks_exact(len).take_while(|c| *c == last).count()
}

/// The loop this request is part of, if it repeats itself at least once.
/// `salt` keeps fingerprints from different customers apart.
pub fn find(body: &Value, salt: &str) -> Option<LoopInfo> {
    let messages = body.get("messages")?.as_array()?;
    // Nearly always there is no loop, and the newest steps alone show it. That
    // spares long conversations a full reading on every call.
    let newest = steps(messages, 2 * LONGEST_CYCLE);
    if (1..=LONGEST_CYCLE).all(|len| times_round(&newest, len) < 2) {
        return None;
    }
    let steps = steps(messages, usize::MAX);
    // The shortest cycle wins ties: A,A,A,A is "A four times", not "AA twice".
    let (len, repeats) = (1..=LONGEST_CYCLE)
        .map(|len| (len, times_round(&steps, len)))
        .max_by_key(|(len, times)| (*times, usize::MAX - len))?;
    if repeats < 2 {
        return None;
    }
    let mut cycle: Vec<&Step> = steps[steps.len() - len..].iter().collect();
    // Same fingerprint whichever step of the cycle we are at.
    cycle.sort_by(|a, b| a.print.cmp(&b.print));
    let mut hash = Sha256::new();
    hash.update(salt);
    if let Some(first) = messages.iter().find(|m| m["role"] == "user") {
        hash.update(first["content"].to_string());
    }
    let mut tools: Vec<&str> = Vec::new();
    for step in cycle {
        hash.update([0]);
        hash.update(&step.print);
        for t in &step.tools {
            if !tools.contains(&t.as_str()) {
                tools.push(t);
            }
        }
    }
    let id = hash.finalize().iter().take(10).map(|b| format!("{b:02x}")).collect();
    Some(LoopInfo {
        id,
        tool: tools.join(", ").chars().take(MAX_TOOL_NAME).collect(),
        repeats: repeats as u32,
        cut: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn call(id: usize, tool: &str, input: &str, result: &str) -> Vec<Value> {
        vec![
            json!({"role": "assistant", "tool_calls": [{"id": format!("c{id}"), "type": "function",
                "function": {"name": tool, "arguments": input}}]}),
            json!({"role": "tool", "tool_call_id": format!("c{id}"), "content": result}),
        ]
    }

    fn chat(turns: Vec<Vec<Value>>) -> Value {
        let mut m = vec![json!({"role": "system", "content": "s"}), json!({"role": "user", "content": "find my order"})];
        m.extend(turns.into_iter().flatten());
        json!({"messages": m})
    }

    #[test]
    fn same_call_same_result_is_a_loop() {
        let turns = (0..5).map(|i| call(i, "lookup", if i % 2 == 0 { r#"{"a":1,"b":2}"# } else { r#"{ "b": 2, "a": 1 }"# }, "none"));
        let l = find(&chat(turns.collect()), "x").unwrap();
        assert_eq!((l.repeats, l.tool.as_str()), (5, "lookup"));
    }

    #[test]
    fn progress_is_not_a_loop() {
        let paging = (0..6).map(|i| call(i, "list", &format!(r#"{{"page":{i}}}"#), "rows")).collect();
        assert_eq!(find(&chat(paging), "x"), None);
        // Waiting for something that changes.
        let polling = (0..6).map(|i| call(i, "status", "{}", &format!("{i}0%"))).collect();
        assert_eq!(find(&chat(polling), "x"), None);
    }

    #[test]
    fn going_round_in_two_steps_is_found_with_one_fingerprint() {
        let step = |i: usize| if i.is_multiple_of(2) { call(i, "search", "{}", "x") } else { call(i, "read", "{}", "y") };
        let a = find(&chat((0..8).map(step).collect()), "x").unwrap();
        let b = find(&chat((0..9).map(step).collect()), "x").unwrap();
        assert_eq!((a.repeats, b.repeats), (4, 4));
        assert_eq!(a.id, b.id);
    }

    #[test]
    fn a_new_question_starts_afresh() {
        let mut c = chat((0..5).map(|i| call(i, "lookup", "{}", "none")).collect());
        let m = c["messages"].as_array_mut().unwrap();
        m.push(json!({"role": "user", "content": "try again"}));
        assert_eq!(find(&c, "x"), None);
        c["messages"].as_array_mut().unwrap().extend(call(9, "lookup", "{}", "none"));
        assert_eq!(find(&c, "x"), None);
    }

    #[test]
    fn plain_chats_and_odd_input_are_ignored() {
        for body in [json!({}), json!({"messages": "hi"}), json!({"messages": []}), json!({"messages": [1, null]}),
            json!({"messages": [{"role": "tool"}]}), json!({"messages": [{"role": "user", "content": "hi"}]})]
        {
            assert_eq!(find(&body, "x"), None);
        }
    }

    #[test]
    fn another_conversation_has_another_fingerprint() {
        let turns = || (0..3).map(|i| call(i, "lookup", "{}", "none")).collect::<Vec<_>>();
        let (a, mut other) = (chat(turns()), chat(turns()));
        other["messages"][1]["content"] = json!("something else");
        assert_ne!(find(&a, "x").unwrap().id, find(&other, "x").unwrap().id);
        assert_ne!(find(&a, "x").unwrap().id, find(&a, "y").unwrap().id);
    }
}
