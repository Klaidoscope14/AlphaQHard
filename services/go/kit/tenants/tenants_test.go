package tenants

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

type fake struct {
	ids  []string
	down bool
}

func (f *fake) Query(context.Context, *dynamodb.QueryInput, ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error) {
	if f.down {
		return nil, errors.New("down")
	}
	out := &dynamodb.QueryOutput{}
	for _, id := range f.ids {
		out.Items = append(out.Items, map[string]types.AttributeValue{"sk": &types.AttributeValueMemberS{Value: id}})
	}
	return out, nil
}

func TestNewCustomersAppearAndOutagesKeepTheList(t *testing.T) {
	f := &fake{}
	l := New(f, "dev, ")
	if got := l.Get(context.Background()); !slices.Equal(got, []string{"dev"}) {
		t.Fatal(got)
	}
	f.ids = []string{"acme", "dev"}
	want := []string{"dev", "acme"}
	if got := l.Get(context.Background()); !slices.Equal(got, want) {
		t.Fatal(got)
	}
	f.down = true
	if got := l.Get(context.Background()); !slices.Equal(got, want) {
		t.Fatal(got)
	}
}
