Eight fiscal quarters, 2024Q4 to 2026Q3. The latest is the 10-Q for the quarter ended 2026-09-30, accession 0001018724-26-000040, filed 2026-10-30. Every figure comes from `evidence/workspace/capex/capex_quarterly.csv`. Research for a hackathon idea, not investment advice.

## Takeaways

- Capex (`us-gaap:PaymentsToAcquireProductiveAssets`, cash-flow line "Purchases of property and equipment") reached USD 77,259,000,000 in 2026Q3, up 120.1% on 2025Q3. It rose in every quarter from 2025Q1 onward. Trailing four quarters: USD 215,192,000,000, up 79.1% on the prior four (CX-001 to CX-003).
- AWS takes most of the money. Its net additions (`us-gaap:SegmentExpenditureAdditionToLongLivedAssets`, segment note "Total net additions to property and equipment") were 73.0% of the 2026Q3 total. Over the trailing four quarters its share was 73.9%, up from 66.1% a year earlier. AWS additions grew about 3.1 times from 2024Q4 to 2026Q3 (CX-004, CX-005, CX-013).
- North America and International are growing too, but more slowly. International's USD 6,068,000,000 in 2026Q3 is its high for the window. Corporate stays small (CX-006 to CX-008).
- Technology and infrastructure expense (`amzn:TechnologyAndInfrastructureExpense`) rose 23.6% over the trailing four quarters, much slower than capex. Capex divided by this expense went from 1.18 to 2.22. Depreciation from today's build-out has not yet reached the income statement (CX-009 to CX-011).
- What this means for the team: Amazon's spending points at AWS infrastructure, including the servers, networking equipment and data centres that the filing says these costs cover.

## Gaps

- The filing defines additions as including finance-lease additions and non-cash accruals, so segment additions (`pe_additions`, total) do not equal cash capex (`capex_total`). Both are reported; they are not reconciled to each other.
- Finance-lease sub-items (`amzn:AssetsHeldUnderFinanceLeasesMember`) are left out of the segment split so that segments add up to the total. No members fell into `other`.
- 2024Q4 and 2025Q4 are `derived_fy` (10-K fiscal year minus the 10-Q nine months). No quarter in the window is missing.
- The XBRL facts have no AI-specific or chip-specific capex line, so the split between AI and general infrastructure is not covered.
- Nesting unavailable; slices were done in sequence.

## Failed sources

none

## Skills invoked

- `dataviz`: invoked (attempt 1) for the palette, the chart form and the labels in `capex_by_segment.html`.
- `anthropic-skills:deep-research`: invoked (attempt 1), method only, with no search or fan-out. Each concept was checked against its statement or note label in the filing text.
- `social-media-skills:content-research-and-sourcing`: invoked (attempt 1). Every figure traces to an accession and a sec.gov URL. Nothing comes from memory or news.
