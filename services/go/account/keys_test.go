package main

import "testing"

func TestHashMatchesTheRustServices(t *testing.T) {
	// Same value is checked in crates/aq-store/src/keys.rs.
	if got := hashKey("aqk_test"); got != "a91e29c4ced52ae012779059843152d43a8679fd3126b42011bde1a69e977bc2" {
		t.Fatal(got)
	}
}

func TestCustomerKeys(t *testing.T) {
	k := customerKey("internal", "acme", "ext-1")
	if k != customerKey("internal", "acme", "ext-1") {
		t.Fatal("the same connection must give the same key")
	}
	for _, other := range []string{
		customerKey("internal", "other", "ext-1"), customerKey("internal", "acme", "ext-2"), customerKey("rotated", "acme", "ext-1"),
	} {
		if other == k {
			t.Fatal("keys must differ by customer, connection and internal key")
		}
	}
}
