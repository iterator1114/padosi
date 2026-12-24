# Padosi backend

Node.js + TypeScript + Fastify. Ek codebase, kai entrypoints: Core API, notification worker, alerts fan-out worker, outbox relay, scheduled jobs. Design: [architecture.html](../docs/architecture.html), poora schema aur rules: [engineering.html](../docs/engineering.html).

## Shuru kaise karein

Zaroorat: Node 22.12+ (CI me Node 24), ek Supabase (Postgres) project aur ek Upstash (Redis) database. Dono free plan me chalte hain, Mumbai region lo.

```bash
npm install
npm run setup:env        # .env banata hai, fresh secrets ke saath
# .env me MIGRATION_DATABASE_URL, DATABASE_URL aur REDIS_URL daalo (neeche dekho)
npm run migrate          # tables banata hai
npm run dev              # API → http://localhost:3000, docs → /docs
```

- `MIGRATION_DATABASE_URL`: Supabase → Connect → **Session pooler** (port 5432), aakhir me `?sslmode=no-verify`.
- `DATABASE_URL`: wahi URL, par user `padosi_app.<project-ref>`. Pehle `npm run migrate` ke baad Supabase SQL Editor me ek baar: `ALTER ROLE padosi_app LOGIN PASSWORD '<naya password>';`
- `DATABASE_POOL_MAX=3`: free plan me connections kam milte hain.
- `REDIS_URL`: Upstash ka `rediss://` URL.
- `npm run seed` (optional): Gurgaon ki ek sample colony (Block A aur C, flat 101 se 402) aur 4 sample verified padosi. Ye padosi login nahi kar sakte.
- `npm run dev:make-admin -- <mobile>` (optional): aapke account ko us colony ka verified RWA admin bana deta hai, jisme aapne app se join kiya hai. Phir app me dobara login karo. Sirf local/dev ke liye.

`dev:relay`, `dev:worker` aur `dev:alerts` ko SQS chahiye. Login aur profile ke liye inki zaroorat nahi.

### SQS (notifications ke liye, bina Docker)

Dev me bhi asli AWS SQS use hota hai. Free tier me har mahine 10 lakh requests free hain.

1. AWS Console → IAM → naya user (jaise `padosi-dev-sqs`) → policy `AmazonSQSFullAccess` → Access key banao.
2. `.env` me `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` aur `AWS_REGION=ap-south-1` daalo.
3. `npm run setup:sqs -- dev`: 4 queues banata hai (`padosi-dev-default`, `padosi-dev-sos` aur dono ki `-dlq`). Jo do URLs print hon, unhe `.env` me `SQS_DEFAULT_QUEUE_URL` aur `SQS_SOS_QUEUE_URL` me daalo.
4. Teen terminal: `npm run dev:relay`, `npm run dev:worker`, `npm run dev:alerts`.

Push: `PUSH_PROVIDER=console` pe push sirf worker ke log me dikhta hai. Phone pe asli push ke liye `PUSH_PROVIDER=expo` (Expo dev build chahiye, Expo Go me nahi).

Relay `DATABASE_URL` pe `LISTEN outbox_new` karta hai, taaki naya event turant SQS me jaaye. Supabase ka **transaction pooler (port 6543) LISTEN nahi karta**: session pooler (5432) ya direct connection chahiye. Alag URL chahiye to `RELAY_LISTEN_DATABASE_URL`. LISTEN na chale to relay har 500 ms poll karta hai.

Local login: `POST /v1/auth/otp/request` bhejo. `SMS_PROVIDER=console` ho to OTP API ke log me dikhega. `SMS_PROVIDER=messagecentral` ho to OTP asli SMS se phone par aayega (`MESSAGECENTRAL_AUTH_TOKEN` chahiye).

## Commands

| Command                                                 | Kaam                                                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `npm run dev`                                           | API, file badalne pe restart                                                                              |
| `npm run dev:all`                                       | API + relay + worker + jobs ek hi process me (sirf local/dev)                                             |
| `npm test`                                              | Unit tests (DB nahi chahiye)                                                                              |
| `npm run test:integration`                              | Asli Postgres + Redis pe login flow (`npm run seed` pehle; `.env` wale database me nakli user banata hai) |
| `npm run typecheck` · `npm run lint` · `npm run format` | Code quality                                                                                              |
| `npm run build`                                         | `dist/` banata hai (production)                                                                           |
| `npm run migrate`                                       | Naye SQL migrations chalata hai                                                                           |
| `npm run job <name>`                                    | Ek scheduled job, jaise `cleanup-idempotency-keys`                                                        |
| `npm run setup:sqs -- <env>`                            | AWS me us env ki SQS queues + dead-letter queues banata/update karta hai                                  |

## Folder structure

```
backend/
├── src/
│   ├── main/                 # entrypoints, har ek alag ECS service
│   │   ├── api.ts            # REST + WebSocket
│   │   ├── worker.ts         # default queue: push, SMS, receipts
│   │   ├── alerts-worker.ts  # sos queue: SOS + alerts (alag deploy, kabhi 0 nahi)
│   │   ├── relay.ts          # outbox → SQS
│   │   ├── jobs.ts           # node dist/main/jobs.js <name>
│   │   └── migrate.ts        # forward-only SQL migrations
│   ├── config/env.ts         # saari config, startup pe validate
│   ├── platform/             # sab modules ke liye shared, business logic nahi
│   │   ├── container.ts      # db, redis, queue, tokens… ek baar banake pass hote hain
│   │   ├── db/               # pg pool, Drizzle schema, withTenantTx (RLS)
│   │   ├── http/             # Fastify app, error format, auth, rate limit, idempotency, health
│   │   ├── security/         # JWT (ES256), HMAC, AES-GCM (PII)
│   │   ├── queue/            # SQS client + consumer loop
│   │   ├── outbox/           # enqueue (same transaction) + relay
│   │   ├── realtime/         # WebSocket hub, Redis pub/sub
│   │   └── providers/        # SMS, push (Expo), storage (aage: payments)
│   ├── modules/              # har feature ek module, /v1 ke neeche
│   │   ├── identity/         # OTP login, refresh, logout, /me, sessions (reference module)
│   │   ├── colony/           # colony search, blocks, join request, nayi colony ki request
│   │   └── notifications/    # inbox, settings, notify() (push + live), EN/HI templates
│   ├── workers/              # queue handlers (topic → function)
│   └── jobs/                 # scheduled jobs
├── migrations/               # 0001_init.sql … (source of truth)
├── tests/unit · tests/integration
└── scripts/                  # setup-env, seed-dev, make-dev-admin
```

## Naya module kaise banayein

`modules/identity` ko copy-pattern samjho:

1. `schemas.ts`: zod se request aur response. Fields Figma se milao.
2. `routes.ts`: sirf HTTP. `parse()` se input lo, service call karo, status code do.
3. `service.ts`: saare business rules. Ek service call ek transaction hai. Tenant data `withTenantTx(db, { userId, nbhdIds }, …)` se, event `enqueue(tx, 'module.event', …)` se usi transaction me.
4. `repo.ts`: sirf is module ki tables. Doosre module ki table kabhi seedha query mat karo.
5. Nayi table: `migrations/000N_name.sql` (RLS policy ke saath) + `platform/db/schema.ts` me columns.
6. Queue pe kaam: `workers/*-handlers.ts` me topic ka handler (idempotent hona chahiye).
7. Module ko `modules/index.ts` me register karo.
8. Swagger: route me `schema` (`tags`, `summary`, zod `body`/`params`, `response`) aur special error codes `config.errors` me do. `/docs` apne aap update hota hai.

## API docs (Swagger)

`npm run dev` ke baad **http://localhost:3000/docs** kholo. OpenAPI JSON: `/docs/json` (isse frontend types generate kar sakta hai).

1. `POST /v1/auth/otp/request` → **Try it out** → apna number → **Execute**. `SMS_PROVIDER=messagecentral` par asli SMS jaata hai.
2. `otp_session_id` aur code `POST /v1/auth/otp/verify` me daalo.
3. `access_token` copy karo → upar **Authorize** → paste. Ab lock wali APIs chalengi.

| `APP_ENV`         | `/docs`                                                          |
| ----------------- | ---------------------------------------------------------------- |
| `local`           | Khula                                                            |
| `dev` / `staging` | Sirf `DOCS_PASSWORD` set ho to. Username `padosi`, wahi password |
| `prod`            | Hamesha band                                                     |

## Deploy (Render)

| Setting           | Value                                   |
| ----------------- | --------------------------------------- |
| Root Directory    | `backend`                               |
| Runtime           | Node                                    |
| Build Command     | `npm ci --include=dev && npm run build` |
| Start Command     | `node dist/main/all-in-one.js`          |
| Health Check Path | `/health/live`                          |

Environment me `.env` ki values daalo, `APP_ENV=dev` aur `NODE_ENV=production` ke saath. `PORT` aur `SQS_ENDPOINT` mat daalo.

**Dev me ek hi free service:** `all-in-one` API ke saath outbox relay, dono queue workers aur jobs (push receipts har 15 min, cleanups har ghante) bhi chalata hai. Free service 15 min bina request ke so jaati hai; events outbox aur SQS me surakshit rehte hain aur agli request pe service jaagte hi chale jaate hain (30–60 s). Staging/prod me ye command chalti hi nahi: wahan `api.js`, `relay.js`, `worker.js`, `alerts-worker.js` alag services hain aur jobs scheduler se.

## Scale ke niyam (inhe mat todo)

- **Stateless API.** Process me koi user state nahi rehta: session Postgres me hai, temporary data Redis me. ECS kitne bhi tasks chala sakta hai.
- **Har write idempotent.** POST/PATCH pe `Idempotency-Key` lagta hai (`config: { idempotent: true }`), aur queue consumers `event_id` se duplicate rokte hain.
- **Outbox, seedha publish nahi.** Data aur event ek transaction me save hote hain. Relay unhe SQS me bhejta hai. Isse koi event khota nahi hai.
- **SOS alag lane me.** `sos.*` aur `alert.*` topics alag queue aur alag worker me jaate hain.
- **Fail hua message backoff se dobara.** default queue: 5, 10, 20, 40, 80 s; sos: 1, 2, 4, 8, 16 s. 5 baar fail = dead-letter queue.
- **Notification ek event pe ek hi baar.** `notify()` (user, event id) pe unique row banata hai; retry sirf bache hue push bhejta hai.
- **RLS doosri suraksha hai.** API `padosi_app` role se connect hoti hai, jo RLS bypass nahi kar sakta. Har tenant query `withTenantTx` se chalti hai.
- **Secure by default.** Har route pe login chahiye, jab tak `config: { public: true }` na lagaya ho.
- **Dependencies jaldi fail hoti hain.** Redis commands pe 1 s timeout aur DB statements pe 10 s timeout hai. Health check 1.5 s me jawab deta hai.
- **Config ek jagah.** Prices, limits aur keys env/config se aate hain. Code me hard-code nahi.
- **Modules alag.** Koi module doosre ka repo import nahi karta, isliye Stage 2 me alerts, payments ya notifications ko alag service banana aasaan hai.

## Kya ho gaya, kya baaki

Ho gaya: platform layer, identity module (8 endpoints), colony search + join (5 endpoints), migrations (identity + colony tables, RLS, grants), outbox + relay (LISTEN/NOTIFY se turant), queue consumer (backoff + DLQ), WebSocket hub, notifications (inbox, read, settings, push token, Expo push, receipts job), cleanup jobs, CI, Swagger docs, unit + integration tests.

Notifications kab jaate hain: naye phone pe login, purana login dobara use hona, vouch ki request, vouch mila, verified/rejected, document wapas, aur RWA admins ko naya join request ya document. Jobs: `check-push-receipts` (har 15 min), `cleanup-notifications` (roz).

Agla kaam (dev-backlog ke order me):

- **Verification:** 2 neighbours ka vouch, RWA approval, 30 din me pending request expire.
- **Notices, complaints:** apne notifications `templates.ts` me jodo aur handler se `notify()` call karo.
- **Billing + payments:** Razorpay adapter, webhooks, ledger, recon job.
- **Workers, alerts/SOS:** fan-out handlers. SOS ka SMS (hamesha push ke saath) ke liye MSG91 me DLT-approved alert template chahiye; `SmsProvider` abhi sirf OTP bhejta hai.
- **Abhi kaafi nahi hai:**
  - TR-AUTH-04 phone lock
  - JWT keys ko KMS pe le jaana
  - Production SMS: MSG91 adapter ready hai, DLT template id chahiye
  - Terraform
