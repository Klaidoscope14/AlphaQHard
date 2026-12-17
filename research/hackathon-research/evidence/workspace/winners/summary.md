# winners-analyst summary

## Takeaways

- The official galleries for the first two Bharat Builds Tour events list 14 placed projects. Twelve are in `projects.csv`, plus 4 AIdeas winners (N = 16).
- Winners name a concrete user and place (8/16). AWS does the core work (9/16, and 5 of 6 tour winners). They deploy with IaC (7/16) and use voice or Hindi (7/16).
- Winners openly label simulated or fallback parts (6/16). One winning video even says its model was scripted.
- Organisers judge only what is submitted. AWS must appear in the video, write-up-only features score nothing, and repo history must match the event dates.
- Two of 4 measured winning videos ran past 180 s and still won. Treat the three-minute rule as a requirement to comply with, not something judges are seen to enforce strictly.

## Gaps

- Nesting was not used. I ran the slices in sequence to keep within the write boundary and the fetch budget.
- Tier 2 (AWS student events) has no rows. The Student Builder Challenge winners tab listed no projects, and the AI for Bharat winners article was blocked.
- Tier 3 has no Devpost galleries (blocked). I used AWS AIdeas instead. For 3 of the AIdeas rows, AWS services come only from the organiser statement.
- Quench and ClearSky (Environmental Hacks runner-ups) were left out because no AWS evidence was read. Four repos were not read (Expressive captions, Factcade, Quench, ClearSky).
- No transcripts were readable. The "first 20 seconds" section rests on 2 chapter lists. `ui_polish` is unknown for every row except CampusEvac (inferred from its Best UI prize).
- No judge or organiser rationale for individual winners was found. The WeMakeDevs wrap-up blog was not located.

## Failed sources

- https://yourstory.com/2026/06/crop-insurance-conversational-analytics-ai-for-bharat-hackathon: 403 blocked
- https://aws-agent-hackathon.devpost.com/project-gallery: 403 blocked
- https://aws.amazon.com/blogs/aws/congratulations-to-the-partyrock-generative-ai-hackathon-winners: article body truncated (navigation only)
- https://github.com/AfreenInnovates/campus: 404
- https://www.youtube.com/watch?v=XVr34XeXvlE and https://www.youtube.com/watch?v=cdspylgoFm4: WebFetch got no metadata (JS-only). Recovered with Playwright; the caption track came back empty.

## Skills invoked

- anthropic-skills:deep-research: invoked. Its coordinator flow writes outside my folder, so I applied its method inline: planned queries, about 10 searches, primary pages first, and cross-checks of gallery claims against repos and videos.
- social-media-skills:viral-reverse-engineering: invoked. I used a mechanism-over-surface teardown and counterfactuals (winners vs runner-ups), and kept anything seen in fewer than 3 projects out of the patterns.
- social-media-skills:content-research-and-sourcing: invoked. Placings, team sizes and quotes were confirmed on the primary gallery, rules and video pages, and every claim cites its page.
