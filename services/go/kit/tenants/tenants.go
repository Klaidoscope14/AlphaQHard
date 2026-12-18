// Package tenants reads the list of customers, so a new one needs no restart.
// Table `tenants`: pk = TENANT, sk = customer id.
package tenants

import (
	"context"
	"log/slog"
	"slices"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const Table = "tenants"

// Reader is the part of DynamoDB this needs.
type Reader interface {
	Query(context.Context, *dynamodb.QueryInput, ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error)
}

type List struct {
	db    Reader
	fixed []string
	last  []string
}

// New makes a list for one loop (not safe for several at once). `fixed` ids,
// comma-separated, are always included.
func New(db Reader, fixed string) *List {
	l := &List{db: db}
	for _, id := range strings.Split(fixed, ",") {
		if id = strings.TrimSpace(id); id != "" {
			l.fixed = append(l.fixed, id)
		}
	}
	l.last = l.fixed
	return l
}

// Get returns every customer, or the last known list if it cannot be read.
func (l *List) Get(ctx context.Context) []string {
	out := slices.Clone(l.fixed)
	for p := dynamodb.NewQueryPaginator(l.db, &dynamodb.QueryInput{
		TableName: aws.String(Table), KeyConditionExpression: aws.String("pk = :pk"),
		ExpressionAttributeValues: map[string]types.AttributeValue{":pk": &types.AttributeValueMemberS{Value: "TENANT"}},
	}); p.HasMorePages(); {
		page, err := p.NextPage(ctx)
		if err != nil {
			slog.Warn("could not read the customer list; using the last one", "err", err)
			return l.last
		}
		for _, it := range page.Items {
			if id, ok := it["sk"].(*types.AttributeValueMemberS); ok && !slices.Contains(out, id.Value) {
				out = append(out, id.Value)
			}
		}
	}
	l.last = out
	return out
}
