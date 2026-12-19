package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/pricing"
	pricingtypes "github.com/aws/aws-sdk-go-v2/service/pricing/types"
)

// HoursPerMonth is the usual cloud billing convention (365 × 24 / 12).
const HoursPerMonth = 730.0

// GPUCard is one GPU server type with its on-demand price in a region.
type GPUCard struct {
	InstanceType string  `json:"instance_type"`
	GPUs         float64 `json:"gpus"` // can be a fraction (g6f.large has 1/8 of a GPU)
	GPUMemory    string  `json:"gpu_memory"`
	VCPUs        int     `json:"vcpus"`
	Memory       string  `json:"memory"`
	USDPerHour   float64 `json:"usd_per_hour"`
	USDPerMonth  float64 `json:"usd_per_month"`
	// Which on-demand vCPU limit applies: "G and VT" or "P".
	QuotaGroup string `json:"quota_group"`
}

// quotaGandVT is the Service Quotas code for running on-demand G and VT instances.
const quotaGandVT = "L-DB2E81BA"

// priceRecord is the part of a Price List API product we read.
type priceRecord struct {
	Product struct {
		Attributes map[string]string `json:"attributes"`
	} `json:"product"`
	Terms struct {
		OnDemand map[string]struct {
			PriceDimensions map[string]struct {
				Unit         string            `json:"unit"`
				PricePerUnit map[string]string `json:"pricePerUnit"`
			} `json:"priceDimensions"`
		} `json:"OnDemand"`
	} `json:"terms"`
}

// parseCard turns one Price List record into a card; ok is false if it has no hourly USD price.
func parseCard(raw string) (GPUCard, bool) {
	var r priceRecord
	if json.Unmarshal([]byte(raw), &r) != nil {
		return GPUCard{}, false
	}
	a := r.Product.Attributes
	var hourly float64
	for _, term := range r.Terms.OnDemand {
		for _, dim := range term.PriceDimensions {
			if strings.HasPrefix(dim.Unit, "Hrs") {
				if v, err := strconv.ParseFloat(dim.PricePerUnit["USD"], 64); err == nil {
					hourly = v
				}
			}
		}
	}
	if hourly <= 0 || a["instanceType"] == "" {
		return GPUCard{}, false
	}
	gpus, _ := strconv.ParseFloat(a["gpu"], 64)
	vcpus, _ := strconv.Atoi(a["vcpu"])
	group := "G and VT"
	if strings.HasPrefix(a["instanceType"], "p") {
		group = "P"
	}
	return GPUCard{
		InstanceType: a["instanceType"], GPUs: gpus, GPUMemory: a["gpuMemory"], VCPUs: vcpus, Memory: a["memory"],
		USDPerHour: hourly, USDPerMonth: hourly * HoursPerMonth, QuotaGroup: group,
	}, true
}

// gpuCatalog fetches and caches GPU prices from AWS (read-only, free).
type gpuCatalog struct {
	region string
	mu     sync.Mutex
	cards  []GPUCard
	at     time.Time
	err    string
}

func (g *gpuCatalog) get(ctx context.Context) ([]GPUCard, string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.cards != nil && time.Since(g.at) < 24*time.Hour {
		return g.cards, g.err
	}
	cards, err := fetchGPUPrices(ctx, g.region)
	if err != nil {
		slog.Warn("could not read AWS GPU prices", "err", err)
		g.err = "We could not read the GPU prices from AWS right now."
		return g.cards, g.err
	}
	g.cards, g.at, g.err = cards, time.Now(), ""
	return g.cards, ""
}

func fetchGPUPrices(ctx context.Context, region string) ([]GPUCard, error) {
	// The Price List API is served from us-east-1; it covers every region.
	cfg, err := config.LoadDefaultConfig(ctx, config.WithRegion("us-east-1"))
	if err != nil {
		return nil, err
	}
	client := pricing.NewFromConfig(cfg)
	filter := func(field, value string) pricingtypes.Filter {
		return pricingtypes.Filter{Type: pricingtypes.FilterTypeTermMatch, Field: aws.String(field), Value: aws.String(value)}
	}
	in := &pricing.GetProductsInput{
		ServiceCode: aws.String("AmazonEC2"),
		Filters: []pricingtypes.Filter{
			filter("regionCode", region), filter("instanceFamily", "GPU instance"), filter("operatingSystem", "Linux"),
			filter("tenancy", "Shared"), filter("preInstalledSw", "NA"), filter("capacitystatus", "Used"),
		},
	}
	seen := map[string]bool{}
	var cards []GPUCard
	for p := pricing.NewGetProductsPaginator(client, in); p.HasMorePages(); {
		page, err := p.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, raw := range page.PriceList {
			if c, ok := parseCard(raw); ok && !seen[c.InstanceType] {
				seen[c.InstanceType] = true
				cards = append(cards, c)
			}
		}
	}
	sort.Slice(cards, func(i, j int) bool { return cards[i].USDPerHour < cards[j].USDPerHour })
	return cards, nil
}
