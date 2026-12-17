## Takeaways

- Window 2025-12-10 to 2026-12-10, yfinance adjusted close. AMZN returned 7.81%, second only to WMT (11.03%). META was flat (0.22%); MSFT (-6.96%), SHOP (-13.19%) and GOOGL (-14.83%) fell (`metrics.csv`).
- AMZN's maximum drawdown was -19.64%, from 2026-01-09 to 2026-02-13. Every peer had a deeper drawdown, from WMT (-23.34%) to SHOP (-44.16%).
- AMZN's earnings-day reactions: -5.55% (2026-02-06), +0.77% (2026-04-30), +15.32% (2026-07-31) and -1.41% (2026-10-30). The Q2 2026 reaction was AMZN's largest daily move.
- Large-move rule (in code): a day counts as a large move when the absolute daily return is at least 2.5 times that ticker's daily-return standard deviation over the window. For AMZN that threshold is 5.50%. AMZN had 4 large moves:
  - 2 were earnings days (2026-02-06 and 2026-07-31).
  - 2026-04-09 (+5.60%) followed an 8-K filed on 2026-04-08 at 18:02 ET (Item 7.01) that furnished the annual Letter to Shareholders. Same-day headlines name the letter.
  - 2026-11-04 (+6.12%) was market-wide: peers averaged +4.42% and MSFT rose 6.68%.
  - No AMZN move is unexplained.
- Release times come from the 8-K `acceptanceDateTime` field. Its trailing "Z" really does mean UTC. Checked against Walmart's known 07:00 ET pre-market releases (06:59 ET) and Amazon's after-close releases (16:05 to 16:25 ET).

## Gaps

- Peer large moves have no news search, so 9 peer rows are `unexplained` (low confidence). Peer earnings come from SEC 8-K Item 2.02 filings.
- News headlines only support the attributions; they are not the primary source. Each Google News link stays a `news.google.com` redirect (resolving needs JavaScript).
- AMZN's 2026-04-09 move also had other same-day headlines (a Globalstar deal, AWS AI revenue); confidence medium.
- The 2026-11-04 headlines point to the US midterm-election result, but this pipeline does not confirm that from a primary source.
- Chart not screenshotted (no renderer).

## Failed sources

- none. The yfinance download, 6 SEC submissions files, 3 AMZN 8-K documents and 4 Google News RSS feeds were all cached under `evidence/data/raw/market-quant/`.

## Skills invoked

- `dataviz`: invoked. Reference palette slots 1 to 6 in fixed order, emphasised AMZN line, legend, unified hover, labels on large moves only.
- `anthropic-skills:deep-research`: invoked, method only. I did not search or fan out to subagents. For each move I planned the candidate causes in a fixed order (earnings, 8-K, market-wide, news) and checked them against at least 2 source types (SEC filing plus price data or RSS headline).
- `social-media-skills:content-research-and-sourcing`: invoked. The primary filing is cited over headlines, and each event is matched to its filing acceptance date or headline publication date.
