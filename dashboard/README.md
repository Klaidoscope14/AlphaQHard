# Dashboard and public website

Next.js. The pages after sign-in are in `src/app/(app)`, the public website in `src/app/(site)`. The browser talks only to the routes in `src/app/api`, which check the sign-in and pass requests on to our services (`src/lib/backend.ts`).

```bash
npm run dev:mock   # sample data, no services needed
npm run lint
npm run build && npm test
```

With the real services, run `make dev` from the top of the repository instead.
