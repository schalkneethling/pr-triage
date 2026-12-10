# Secrets management for a PR-triage GitHub Action (CI runtime and local development)

Research date: 2026-12-08. All claims are sourced from pages fetched on this date unless marked as an inference or gap.

## 1. GitHub Actions secrets: levels, encryption, masking, forks, environments, and how an action should receive a key

### Takeaway
GitHub's own encrypted secrets are enough for the Action at runtime. They come in repository, environment, and organization levels. They are encrypted client-side with libsodium sealed boxes, and they are redacted from logs on an exact-match basis only. Fork pull requests do not receive them. The consuming workflow passes the key to the Action as a `with:` input or an `env:` variable. Inside a JavaScript action, the key is read with `core.getInput` and should also be registered with `core.setSecret`.

### Cited Findings
**Levels and access**
- Three levels exist: repository, environment, and organization. Repository secrets require `write` access (organization repos) or collaborator status (personal repos). Environment secrets require repo ownership (personal) or `admin` (org). Organization owners create organization secrets with an access policy of all repositories, private repositories only, or selected repositories. — [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)
- Organization-level secrets are "not accessible by private repositories for GitHub Free." — [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)
- "Any user with write access can read all repository secrets," so credentials should carry only the permissions they need. — [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)

**Encryption**
- "Secrets use Libsodium sealed boxes, so that they are encrypted before reaching GitHub." — [Secrets (concepts)](https://docs.github.com/en/actions/concepts/security/secrets)
- When setting secrets through the REST API, you encrypt the value yourself against the repo's public key. For Node.js the docs recommend `libsodium-wrappers`. — [About encrypting secrets for the REST API](https://docs.github.com/en/rest/guides/encrypting-secrets-for-the-rest-api)

**Log masking and its limits**
- "GitHub Actions automatically redacts the contents of all GitHub secrets that are printed to workflow logs," but "Because there are multiple ways a secret value can be transformed, this redaction is not guaranteed." The runner redacts only secrets used within the current job. — [Secrets (concepts)](https://docs.github.com/en/actions/concepts/security/secrets)
- Never use structured data (JSON, XML, YAML) as a secret. Redaction relies on exact matches, so create one secret per sensitive value. — [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)
- Derived values (for example a JWT built from a private key) and transformed values (Base64, URL-encoded) must also be registered as secrets to be redacted. — [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)
- `::add-mask::VALUE` "causes the value to be treated as a secret and redacted from logs." Use it for sensitive values not stored as GitHub secrets. — [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)
- In the toolkit, `core.setSecret('myPassword')` "registers the secret with the runner to ensure it is masked in logs." — [actions/toolkit core package](https://github.com/actions/toolkit/tree/main/packages/core)
- Audit how secrets are handled: review the code of the repo and any actions used, and check run logs after testing valid and invalid inputs. — [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)

**Forks, Dependabot, reusable workflows**
- "Secrets are not passed to the runner when a workflow is triggered from a forked repository," except `GITHUB_TOKEN`. — [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)
- "Secrets are not available to workflows triggered by Dependabot events." — same source
- "Secrets are not automatically passed to reusable workflows." — same source
- Avoid `pull_request_target` unless the workflow truly needs privileged context. Workflows using `pull_request_target` or `workflow_run` must not check out untrusted code, including fork PR code. `workflow_run` is generally better for privilege separation. — [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)

**Environment protection**
- "A workflow job cannot access environment secrets until approval is granted by required approvers." — [Secrets (concepts)](https://docs.github.com/en/actions/concepts/security/secrets); same guidance in [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)

**Size**
- Secrets larger than 48 KB need a workaround: encrypt a file with `gpg` (AES256), commit it, and store only the passphrase as a secret. With that workaround, "GitHub does not redact secrets that are printed in logs." Base64 "is not a substitute for actual encryption." — [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)

**Passing a key to an action**
- To make a secret available to an action, the workflow must pass it as an input or environment variable, using the `secrets` context. Check the action's README for which inputs or env vars it expects. — [Secrets (concepts)](https://docs.github.com/en/actions/concepts/security/secrets); [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)
- An unset secret evaluates to an empty string. Secrets cannot be referenced directly in `if:` conditionals; map them to job-level env vars first. — [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)
- "Avoid passing secrets between processes from the command line, whenever possible." Prefer environment variables, `STDIN`, or other mechanisms. — same source
- `core.getInput('inputName', { required: true })` reads an input and returns a string. If `required` is false, the input should have a default in `action.yml`. — [actions/toolkit core package](https://github.com/actions/toolkit/tree/main/packages/core)

**Other hardening relevant to an action that consumers install**
- Set default `GITHUB_TOKEN` permissions to read-only and raise per job only where needed. — [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)
- Lock workflow dependencies with a lockfile where available, which "supersedes SHA pinning where adopted"; otherwise pin third-party actions to a full-length commit SHA from the action's own repo. Tags can be moved or deleted. — [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use)
- OpenID Connect lets workflows "stop storing these credentials as long-lived secrets" for cloud access. — [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)

### Inferences
- An input (`with: anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}`) is the more discoverable interface: it is declared in `action.yml`, documented in the Marketplace listing, and can be marked `required`. An env var (`ANTHROPIC_API_KEY`) matches what the Anthropic SDK reads by default. Supporting both, with the input taking precedence, is a common pattern, but the docs fetched here do not prescribe one over the other.
- Because a PR-triage action will typically run on `pull_request`, fork PRs get no secrets. The action should detect an empty key and exit cleanly with a clear message (or skip), rather than fail opaquely. Consumers who want triage on fork PRs face the `pull_request_target` trade-off; the docs say that is safe only if untrusted code is never checked out or executed.
- The Action should never build a JSON blob containing the key, never log request headers, and should call `core.setSecret()` on each key it reads, including any value it derives from a key. This is defense in depth on top of runner masking, because masking is exact-match only.
- Consumers can put the provider keys in a GitHub environment with required reviewers. For a triage bot that runs on every PR, reviewer gating is probably too much friction; environment-scoped secrets without reviewers still limit which jobs can read the key.

### Gaps
- Per-scope count limits (commonly cited as 100 repository, 100 environment, 1,000 organization secrets) and secret naming rules were not on the pages fetched. They are likely on the "Secrets" reference page under docs.github.com/en/actions/reference, which I did not fetch. Verify before quoting numbers.
- Precedence when the same secret name exists at organization, repository, and environment level was not stated on the fetched pages.
- The toolkit README fetched did not document that `getInput` reads `INPUT_<NAME>` env vars, or its trimming behavior. My understanding is that inputs are exposed as `INPUT_` plus the upper-cased name with spaces replaced by underscores (hyphens kept), but this is unverified in this session. It matters for local runs (see section 4).

## 2. 1Password service accounts: cost, plans, limits, scoping, `load-secrets-action`, Connect

### Takeaway
No 1Password page I fetched states a price for service accounts or says they cost extra. The rate-limits page lists limits for individual ("1Password"), Families, Teams, and Business accounts, which implies service accounts exist on all of those plans. The cost of using 1Password in CI is therefore the plan you already pay for, not a separate SKU, but this is an inference, not a quoted statement. Even so, putting a 1Password service account token into GitHub secrets just to fetch an API key that could itself be a GitHub secret adds a hop without adding protection for the Action's consumers.

### Cited Findings
**Availability and cost**
- The service accounts overview says "You can create up to 100 service accounts" and that they are "Subject to rate limits and request quotas." It does not name plans or cost. — [1Password service accounts](https://www.1password.dev/service-accounts/) (developer.1password.com/docs/service-accounts/ now 301-redirects here)
- The get-started page says only "Sign up for 1Password" and links to pricing; it does not say whether service accounts cost extra. Creating one requires adequate account permissions, which an administrator can grant. — [Get started with service accounts](https://www.1password.dev/service-accounts/get-started)
- The consumer pricing page does not mention "service account". It lists "Build securely with 1Password Developer tools" for Individual (Families includes everything in Individual) and a "1Password Developer" row reading "SSH workflows, Git commit signing, and CLI & SDKs." Prices as stated: Individual "Current price: $2.99" (original $3.99), Families "Current price: $4.49" (original $5.99), "Per month. Billed yearly," with a promotional note about the first 12 months for new direct customers. — [1Password pricing](https://1password.com/pricing/password-manager)
- Business pricing: a 1Password FAQ says Business goes from $7.99 to $8.99 per user per month billed annually (USD), and Teams Starter Pack from $19.95 to $24.95; some localized pricing pages still show older figures, so the pages conflict. — [Business pricing FAQ](https://support.1password.com/cs/business-pricing-faq/); [Business pricing](https://1password.com/business/pricing) (this figure came via search summary, not a direct fetch)

**Rate limits** — [Service account rate limits](https://www.1password.dev/service-accounts/rate-limits)

| Account type | Hourly read (per token) | Hourly write (per token) | Daily, per account (read+write) |
|---|---|---|---|
| 1Password Business | 10,000 | 1,000 | 50,000 |
| 1Password Teams | 1,000 | 100 | 5,000 |
| 1Password (individual) and Families | 1,000 | 100 | 1,000 |

- "Hourly limits are scoped per service account token." — same source

**Scoping and restrictions** — [Get started with service accounts](https://www.1password.dev/service-accounts/get-started)
- You cannot grant a service account access to the built-in Personal, Private, or Employee vault, or the default Shared vault. You need a dedicated vault.
- Permissions, vault access, and Environment access are fixed after creation; to change them you create a new service account.
- Service accounts can only be granted read access to 1Password Environments.
- Requires 1Password CLI 2.18.0 or later. The token is shown only once. Use it by exporting `OP_SERVICE_ACCOUNT_TOKEN`; `op user get --me` should show `Type: SERVICE_ACCOUNT`.
- "You control which vaults and Environments are accessible and which actions the service account can perform." — [1Password service accounts](https://www.1password.dev/service-accounts/)

**`1password/load-secrets-action`** — [GitHub: 1Password/load-secrets-action](https://github.com/1Password/load-secrets-action)
- Current major version in all examples: `1password/load-secrets-action@v5`.
- Authenticates with a Service Account (`OP_SERVICE_ACCOUNT_TOKEN` from a GitHub secret), 1Password Connect, or Workload Identity (public preview; uses `OP_WORKLOAD_ID`, `OP_ENVIRONMENT_ID`, `OP_INTEGRATION_KEY`, loads all secrets in a 1Password Environment; mixing auth methods is a configuration error).
- You declare each secret as an `op://vault/item/field` reference in `env:`. By default each becomes a step output (`steps.<id>.outputs.<NAME>`); `export-env: true` exports them as env vars instead. `OP_ENV_FILE` can point at a `.env` template.
- Example comments show loaded values printing as `***`; the README does not describe the masking mechanism.
- Examples use `ubuntu-latest` only; the README does not list supported runner OSes.
- Verbatim quickstart excerpt:
  ```yaml
  - name: Load secret
    id: load_secrets
    uses: 1password/load-secrets-action@v5
    env:
      OP_SERVICE_ACCOUNT_TOKEN: ${{ secrets.OP_SERVICE_ACCOUNT_TOKEN }}
      SECRET: op://app-cicd/hello-world/secret
  ```

**1Password Connect**
- Connect is listed as an auth mode for `load-secrets-action` but the README fetched does not give its env var names. — [load-secrets-action](https://github.com/1Password/load-secrets-action)

### Inferences
- For the author's own repo (dogfooding the Action, or running integration tests in CI), `load-secrets-action` with a service account works, but the root credential is still a GitHub secret (`OP_SERVICE_ACCOUNT_TOKEN`). The gain is central rotation in 1Password, not stronger protection on GitHub. For consumers of the Action, requiring 1Password would be an unreasonable dependency; GitHub secrets are the right default.
- A PR-triage action makes at most a handful of reads per run, so even the individual/Families 1,000-reads-per-day account cap is unlikely to bind for one repo, but it could for a busy monorepo or many repos sharing one account.
- Connect requires self-hosting a server; for a single-maintainer project it is more infrastructure than the problem warrants.

### Gaps
- No fetched page explicitly states that service accounts are free or included on each plan. The rate-limits table strongly implies availability on individual, Families, Teams, and Business. I could not find a support.1password.com article confirming plan eligibility or cost; quote this as "not stated" rather than "free".
- Connect setup details (env var names `OP_CONNECT_HOST` / `OP_CONNECT_TOKEN`, hosting requirements, pricing) were not verified this session.
- Supported runner operating systems for `load-secrets-action@v5` are not listed in the README.

## 3. Varlock: what it is, schema approach, `@sensitive`, redaction, 1Password plugin, CI story, TypeScript usage

### Takeaway
Varlock replaces `.env.example` with a committed `.env.schema` whose comment decorators declare types, sensitivity, and where values come from. It redacts sensitive values from console output and piped stdout, and blocks them in HTTP responses (Node.js). The 1Password plugin uses a service account token by default and can opt in to desktop-app (biometric) auth for local development via `allowAppAuth=forEnv(dev)`. The docs I fetched have no GitHub Actions-specific guidance; their CI advice is to set the service account token through the platform's env var settings.

### Cited Findings
**Installation and loading in Node/TypeScript**
- Requires Node.js 22 or higher. `npx varlock init` installs `varlock` as a dependency, scans for `.env` files, creates `.env.schema`, and may remove `.env.example`. `npx varlock init --agent` runs non-interactively. — [Varlock installation](https://varlock.dev/getting-started/installation/)
- Verbatim Node example:
  ```js
  import 'varlock/auto-load';
  import { ENV } from 'varlock/env';
  const FROM_VARLOCK_ENV = ENV.MY_CONFIG_ITEM; // ✨ recommended
  const FROM_PROCESS_ENV = process.env.MY_CONFIG_ITEM; // 🆗 still works
  ```
  Auto-load calls the varlock CLI, sets resolved values into `process.env`, and initializes `ENV`. — [Varlock JavaScript integration](https://varlock.dev/integrations/javascript/)
- Less invasive alternative: `varlock run -- <your-command>`, e.g. `"start": "varlock run -- node index.js"`. "This will not inject any runtime code, and varlock's `ENV` object will not be available." — same source
- `_VARLOCK_ALLOW_EMPTY_CONFIG=1` silences the startup warning when an app runs with no config items, e.g. "a deploy that ships no `.env` files and reads everything from `process.env`". — same source

**Precedence**
- "varlock will always treat environment variables passed into the process with the most precedence." File precedence, lowest to highest: `.env.schema`, `.env` (not recommended), `.env.local`, `.env.[currentEnv]`, `.env.[currentEnv].local`. `.local` files are gitignored overrides. — [Varlock environments guide](https://varlock.dev/guides/environments/)
- `# @currentEnv=$APP_ENV` sets the environment flag; `# @currentEnv=$VARLOCK_ENV` uses built-in auto-detection from CI or deploy platforms. `# @disable=forEnv(test)` in `.env.local` opts that file out in `test`. — same source

**Sensitivity and leak prevention** — [Varlock secrets guide](https://varlock.dev/guides/secrets/)
- "Marking an item `@sensitive` is a claim that varlock will keep the value out of your output."
- Verbatim schema:
  ```env-spec
  # @defaultSensitive=false
  # ---
  # not sensitive by default (because of the root decorator)
  NON_SECRET_FOO=
  # @sensitive # explicitly marking this item as sensitive
  SECRET_FOO=
  ```
- Console redaction (Node.js runtime): Varlock patches global `console` methods; values are replaced with a partially masked string using `▒`, e.g. `my▒▒▒▒▒`. Stream redaction is opt-in via `@redact={stdout=true}`; `@redact=false` disables redaction.
- HTTP responses (Node.js runtime): outgoing bodies containing a sensitive value throw an error and are never delivered; disable with `@preventLeaks=false`.
- `varlock scan` checks project and build files for plaintext sensitive values, and can scan build output to avoid bundling secrets; it can run as a pre-commit hook (git, husky, lefthook). Values inlined into client bundles are not caught at runtime.
- `varlock run` redacts the child's stdout/stderr when output is piped or redirected (e.g. CI logs, `| tee`), but passes an interactive terminal straight through. `--no-redact-stdout` / `--redact-stdout` override this.
- Items that only inherit sensitivity from `@defaultSensitive` downgrade some errors to warnings; fix with `@sensitive=false` or `@public`.

**1Password plugin** — [Varlock 1Password plugin](https://varlock.dev/plugins/1password/)
- Verbatim schema:
  ```env-spec
  # @plugin(@varlock/1password-plugin)
  # @initOp(token=$OP_TOKEN, allowAppAuth=forEnv(dev), account=acmeco)
  # ---
  # @type=opServiceAccountToken @sensitive @internal
  OP_TOKEN=
  ```
- The plugin "uses a service account making it suitable for CI/CD and production environments." `@type=opServiceAccountToken` is `@internal` by default, so the token itself is not injected into the app.
- Desktop-app auth: opt in with `allowAppAuth=true` (the docs suggest `forEnv(dev)`); requires the `op` CLI on `$PATH` with desktop app CLI integration enabled; "may trigger biometric verification to unlock." It connects "as YOU," so the docs say to enable it only for non-production secrets. `account=` maps to the CLI's `--account`.
- Resolvers: `DB_PASS=op(op://my-vault/database-password/password)`; with multiple instances, `op(dev, op://vault-name/item-name/field-name)`; bulk load with `# @setValuesBulk(opLoadEnvironment(your-environment-id))`.
- `useCliWithServiceAccount=true` uses the `op` binary instead of the WASM SDK, which the page says uses about 400 MB RSS by default.
- CI/CD guidance is limited to setting the service account token through "your platform's env var management UI." No GitHub Actions-specific guidance on this page.
- Connect appears only in an OTP support table, marked unsupported for `?attribute=otp`.

### Inferences
- Because process environment variables always win in Varlock, a value injected by GitHub (via `env:`) would override any `op()` resolver. That makes Varlock safe to leave in a repo that also runs in CI: in CI you can skip Varlock entirely and set env vars, and locally Varlock fills them from 1Password.
- Varlock's console patching and HTTP leak blocking duplicate what the GitHub runner already does for logs. They add value locally (where nothing masks output) and in tests, not inside the published Action.
- The published Action should not depend on `varlock/auto-load` at runtime: it would add a Node 22+ requirement, a CLI invocation, and possibly ~400 MB for the 1Password WASM SDK to every consumer's run, all to read a value GitHub already provides. Keep Varlock as a devDependency used only by local scripts and tests.
- Desktop-app auth (`allowAppAuth=forEnv(dev)`) means local development needs no service account at all. A service account is only needed if the author also wants Varlock+1Password in the Action repo's own CI.

### Gaps
- Exact syntax for TypeScript type generation (e.g. a `@generateTypes` root decorator) was not on the pages fetched; check the Varlock reference docs before using it.
- I did not fetch the dmno-dev/varlock GitHub repo, so I cannot confirm DMNO authorship or any GitHub Action published by the project from a primary source this session.
- No Varlock page fetched documents running under `act` or inside a GitHub Action.

## 4. Recommended split and how to design config loading so CI inputs and local Varlock both work

### Takeaway
Use GitHub encrypted secrets for the Action at runtime (consumers set them; the workflow passes them as inputs). Use Varlock with 1Password desktop-app auth for local development and integration tests. Make the Action's config loader read from Action inputs first and fall back to plain environment variables, and keep Varlock outside the bundled Action, so it only ever supplies environment variables to a local process.

### Cited Findings
- A workflow makes a secret available to an action by passing it as an input or environment variable. — [Secrets (concepts)](https://docs.github.com/en/actions/concepts/security/secrets)
- `core.getInput(name, { required })` reads inputs; `core.setSecret(value)` masks a value in logs. — [actions/toolkit core package](https://github.com/actions/toolkit/tree/main/packages/core)
- Process env vars take highest precedence in Varlock. — [Varlock environments guide](https://varlock.dev/guides/environments/)
- `varlock run -- <cmd>` injects resolved values into the child process without runtime code. — [Varlock JavaScript integration](https://varlock.dev/integrations/javascript/)
- The Anthropic SDK reads `ANTHROPIC_API_KEY` by default, or accepts an explicit key: `new Anthropic({ apiKey: keyFromYourSecretsManager })`. — [Anthropic Developer API keys](https://platform.claude.com/docs/en/manage-claude/api-keys)

### Inferences
Suggested shape (this is a design recommendation, not quoted from any doc):

```
          CI (consumer's workflow)                    Local (author's machine)
  secrets.ANTHROPIC_API_KEY                     1Password vault (desktop app, biometric)
          │  with: anthropic-api-key                       │  op(op://…)
          ▼                                                ▼
  INPUT_* env var set by runner                 varlock run -- node scripts/run-local.ts
          │                                                │  sets ANTHROPIC_API_KEY in process.env
          ▼                                                ▼
          └──────────────► loadConfig() ◄──────────────────┘
                 1. core.getInput('anthropic-api-key')   // CI path
                 2. else process.env.ANTHROPIC_API_KEY   // local / env-var path
                 3. core.setSecret(key); validate non-empty
                 4. return typed Config object → passed to API clients explicitly
```

- Keep one pure function, e.g. `loadConfig(source)`, that takes a reader (inputs or env) and returns a typed object. Pass keys into clients explicitly (`new Anthropic({ apiKey })`) instead of relying on each SDK's own env lookup, so there is one place that decides where a key came from.
- Pitfall: `core.getInput` returns an empty string when the input is missing, not `undefined`, so the fallback must treat `''` as absent. (The "unset secret evaluates to an empty string" behavior is documented in [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions); the empty-string return of `getInput` is inferred from its documented `string` return type.)
- Pitfall: if the action declares `required: true` on the key input, local runs through `getInput` will throw unless the `INPUT_…` variable is set. Either do not mark it required in `action.yml` and validate in code, or have the local harness set the `INPUT_` variable. Hyphenated input names produce env var names with hyphens, which most shells cannot `export` directly; a Node harness that sets `process.env['INPUT_ANTHROPIC-API-KEY']` avoids that (naming rule unverified this session; see section 1 gaps).
- Pitfall: fork PRs deliver empty secrets. The same empty-string check should produce a clear "no API key available (fork PR?)" message and a neutral exit.
- For `act`: `act` runs the workflow locally and takes secrets via its own flags or a secrets file. A safe pattern is `varlock run -- act …`, mapping env vars to `act` secrets, so no plaintext secrets file is written. I did not verify `act`'s current flags this session; read `act --help` before documenting a command.
- Integration tests (e.g. Vitest) can run under `varlock run -- vitest`, so tests read `process.env` and never touch 1Password APIs directly. Mark every provider key `@sensitive` in `.env.schema` and commit only the schema with `op(...)` references, never values.

### Gaps
- No source fetched documents a recommended pattern for combining Action inputs with a local secrets manager; the design above is reasoning from the cited behaviors.
- `act` secret-passing syntax and its support for `node24`-style actions were not verified.

## 5. Key hygiene: least privilege, spend limits, rotation, separate keys

### Takeaway
On Anthropic, spend and rate limits are set per workspace, not per key, so the way to cap a triage bot's spend is a dedicated workspace with its own monthly spend limit and a key scoped to that workspace. Use a service account key (not a personal key) for unattended CI, set an expiration or rotate on a schedule, and disable keys suspected of leaking.

### Cited Findings
**Workspaces and limits** — [Anthropic Workspaces](https://platform.claude.com/docs/en/build-with-claude/workspaces) (canonical URL now platform.claude.com/docs/en/manage-claude/workspaces)
- Workspaces "separate different projects, environments, or teams while maintaining centralized billing and administration." Up to 1,000 per organization by default.
- "Spend limits: Cap monthly spending for a workspace," set at platform.claude.com/spending/spend-limits, with optional email notifications. Rate limits (requests, input tokens, output tokens per minute) are set per workspace and model.
- Workspace limits "can keep a workspace below your organization's limits, but they can't raise those limits." If not set, they match the organization's limits.
- A spend limit on the default workspace might not count some usage (Console playground, Managed Agents, Claude Code/Desktop via Console sign-in). This argues for a non-default workspace for the bot.
- Recommended separation: Development, Staging, Production workspaces, or one workspace per project to track costs separately.
- Developer API keys are scoped to one workspace or to the organization; a workspace-scoped key "can only access resources within that workspace."

**Key types, expiry, rotation** — [Anthropic Developer API keys](https://platform.claude.com/docs/en/manage-claude/api-keys)
- "If a tool that only you run asks for a key, use a personal key. If a shared or unattended workload has to use a key, give it a service account key, which doesn't stop working when one person leaves." Only organization admins can create service account keys. Workspace keys are legacy.
- Expiration is chosen at creation (3 hours, 1 day, 7 days, 30 days, custom, or **Never** "for keys you keep in a secrets manager and rotate yourself") and cannot be changed later. Anthropic emails the creator before expiry for keys lasting 3+ days.
- "Store API keys in a secrets manager, rotate them on a schedule, and disable or delete any key you think has leaked." Disable is reversible; delete is permanent. IP allowlisting (beta) limits where a leaked key works.
- "Keep keys out of source control, client-side code, and prompts."
- For code with an identity provider, Workload Identity Federation needs no long-lived key. — same source

### Inferences
- Recommended setup for the author: a "PR triage – CI" workspace with a modest monthly spend limit and lower rate limits, holding a service account key stored as a GitHub secret; a separate "PR triage – dev" workspace (or personal key with a short expiry) for local work, stored in 1Password and read by Varlock. Separate keys per repo mean a leak in one repo can be disabled without breaking others.
- In the Action's README, advise consumers to do the same: dedicated workspace, spend limit, one key per repo, and environment-scoped secrets.
- Workload Identity Federation could remove the long-lived Anthropic key from GitHub entirely if Anthropic supports GitHub's OIDC tokens as an identity provider. I did not verify GitHub Actions OIDC support for Anthropic WIF this session.

### Gaps
- Anthropic does not document per-key spend limits or per-key permission scopes on the pages fetched; limits are per workspace. Do not claim per-key spend caps.
- I found no documentation this session for key scoping, spend limits, or rotation for the decision-model providers named (SubQ Snap, TypeSafe Jev). Their key-management capabilities need a separate check against each provider's docs.
- Whether Anthropic API keys are covered by GitHub secret scanning auto-revocation was not checked this session.
