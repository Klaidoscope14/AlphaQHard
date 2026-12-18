package main

// Per-customer API keys. A customer's proxy gets its own key, which works only
// for that customer's usage and rules. We store only its SHA-256 hash, in the
// table the ingestion and limit services look keys up in (crates/aq-store).

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	ddbtypes "github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const keysTable = "api_keys"

// customerKey derives a connection's key from our internal key, so the same
// connection link can be shown again without ever storing the key itself.
// A new external ID gives a new, unrelated key.
func customerKey(internalKey, tenant, externalID string) string {
	m := hmac.New(sha256.New, []byte(internalKey))
	m.Write([]byte("customer-key\x00" + tenant + "\x00" + externalID))
	return "aqk_" + hex.EncodeToString(m.Sum(nil))
}

func hashKey(key string) string {
	h := sha256.Sum256([]byte(key))
	return hex.EncodeToString(h[:])
}

func keyRow(hash string) map[string]ddbtypes.AttributeValue {
	return map[string]ddbtypes.AttributeValue{
		"pk": &ddbtypes.AttributeValueMemberS{Value: "KEY#" + hash},
		"sk": &ddbtypes.AttributeValueMemberS{Value: "KEY"},
	}
}

func (s *server) allowKey(ctx context.Context, hash, tenant string) error {
	row := keyRow(hash)
	row["tenant"] = &ddbtypes.AttributeValueMemberS{Value: tenant}
	row["created_ms"] = &ddbtypes.AttributeValueMemberN{Value: strconv.FormatInt(time.Now().UnixMilli(), 10)}
	_, err := s.db.PutItem(ctx, &dynamodb.PutItemInput{TableName: aws.String(keysTable), Item: row})
	return err
}

// revokeKey stops a key from working (within a minute: services remember keys briefly).
func (s *server) revokeKey(ctx context.Context, hash string) error {
	_, err := s.db.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName: aws.String(keysTable), Key: keyRow(hash),
		UpdateExpression:          aws.String("SET revoked = :t"),
		ExpressionAttributeValues: map[string]ddbtypes.AttributeValue{":t": &ddbtypes.AttributeValueMemberBOOL{Value: true}},
	})
	return err
}
