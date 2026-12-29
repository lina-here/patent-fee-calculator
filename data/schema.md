# Data schema

Every `*.json` in `data/` is copied to `site/data/` by `npm run build` (this file stays out). Types: `site/src/engine/types.ts`. Checks:
`checks/load.py` (run by `python3 -m pytest`). Dates `YYYY-MM-DD`. No number in TS or Python code: amounts,
thresholds, periods and rounding live here.

## settings.json

`{stale_days, within_bucket_months, default_years, rates_source, priority_months, priority_restoration_months,
patent_term_years, compare_max, settings_sources, applicant_discounts?}`

- `stale_days`: record `checked_on` older than this -> flagged "may be out of date".
- `within_bucket_months`: totals split "due within N months at published rates" vs "projected".
- `default_years`: default `years_budgeted`; at most `patent_term_years`.
- `stale_days`, `within_bucket_months`, `priority_restoration_months`: whole numbers >= 0; `default_years`,
  `priority_months`, `patent_term_years`: whole numbers >= 1 (date arithmetic; load error otherwise).
- `rates_source`: exchange-rate source for display conversion (`rates.json` `per_eur`). `rates.json` `other` `{source, name, date, per_eur}`:
  second source, only currencies the first lacks; `name` shown to visitors. Every fee currency needs a rate (`fee_currencies_have_a_rate`).
- `priority_months`: priority period (source: Paris Convention Art. 4C(1)); PCT default international filing date and
  direct-route later filings = priority + this.
- `priority_restoration_months`: restoration window after the priority period (source: PCT Rule 26bis.3(a)); PCT
  international filing later than priority + both -> priority lost.
- `patent_term_years`: longest years to budget (source: TRIPS Art. 33, minimum patent term); `years_budgeted` in a
  scenario (form, URL) must be 1..this.
- `compare_max`: product setting (no legal source): most scenarios compared side by side; positive whole number; a
  comparison hash (`#c=`) with more is refused.
- `applicant_discounts?`: product switch, boolean; true -> applicant questions (Advanced settings) and credit
  reductions apply; absent or false -> standard fees only, no applicant questions.
- `settings_sources`: `{<setting>: [{url, part}]}`; required for `priority_months`, `priority_restoration_months`,
  `patent_term_years`; urls on allowed hosts.

## hosts.json

Allowed source hosts. A URL passes when `https` and its host equals an entry or ends with `.` + entry. Applies to
fee, reduction, timing, rounding, translation and competence `sources[].url`, offices' `guide_url`, `schedule_url` and
`recheck.json` watch `url`.

## currencies.json

`{standard, list, source, codes}`: `codes` = ISO 4217 alphabetic codes accepted in versions, rounding and examples.

## facts.json

`{<fact>: {scope: "scenario"|"applicant", type: "enum"|"boolean"|"string"|"number"|"string[]", label, values?, hint?}}`;
`label` = non-empty plain-English noun phrase (gate sheets render conditions with it); `values` exactly when `enum`. `hint` = optional plain text the form shows while the field has focus (what to count).
Conditions may use only these facts. Operators by type: enum, string `eq|in`; boolean `eq`; number `eq|in|gt|gte|lt|lte`; string[] `contains` (a string); values must match the type. Applicant facts = `applicant.<field>` of `Applicant`.

## offices.json

`[{code, name, kind, roles, guide_url, schedule_url, gate: {approved_on, approved_by, sheet}, competence?,
translation?, up_participant?, direct_only?, pct_note?}]`

- `code`: WIPO code (`US`, `EP`, `JP`...), `IB`, `UP`; international-phase authority = `<ROLE>-<CODE>` (`ISA-EP`).
- `kind`: `national|regional|international_authority|unitary|validation_state|extension_state`.
- `NAT-<CC>` (`national`): EPC state's own national patent, filed at its office; separate from that state's `validation_state` entry `<CC>` (European patent).
  Map areas use the `NAT-` code. PCT national route closed there -> `direct_only` with `pct_note`.
- `extension_state`: non-EPC state whose extension/validation fee is paid to the EPO (EP.json records `ext_fee_<CODE>`);
  needs no fee file; `gate` stays all `null`: covered when `EP` is approved (engine and form use EP's gate).
- `validation_state`: EPC state where a granted European patent is validated; fee file `fees/<CODE>.json` (validation
  fee, national renewals after grant) with no `timing` (load error): its dates = EP's (EP file timing, EP overrides,
  `entry_extended.EP`). Own gate decides, but lines only while `EP` is covered (approved, file loaded); else listed
  not covered, reason: the European patent itself is not covered.
- `unitary` (`UP`): European patent with unitary effect, renewals paid to the EPO after grant (Rule 13 UPR); chosen by
  `up_requested` (form: only with `EP`). Fee file `fees/UP.json` with no `timing` (load error): dates = EP's, coverage
  needs `EP` covered, same reason as `validation_state`. Gate sheet: dates come from the European patent, lines only
  once EP is approved. Any `validation_state` or `unitary` entry + an EP file -> EP file needs `timing` (load error:
  without a grant date every such line would be dropped).
- `up_participant` (optional boolean, only on `validation_state`): state takes part in the Unitary Patent. With
  `up_requested`, the form shows it disabled, "(covered by the Unitary Patent)", and `normalise` drops it from
  `ep_states` (hash load too): a classic validation there only without unitary effect.
- `translation` (required on `validation_state`, absent elsewhere): `{requirement: "none"|"claims"|"full"|"other",
  text, sources}`; `text` = non-empty plain English shown in results ("Translation: <text>", with "Translation costs
  are not included."); `sources` non-empty, source rules as fees, urls on allowed hosts. Gate sheet prints both.
- `pct_note` (text, `direct_only` only): shown instead of "not in the PCT" for a country joining the PCT; drop both keys once WIPO
  lists it and the file has `entry_months`.
- `direct_only` (only `true`, only on `national|regional`): office outside the PCT. Its file's `timing` has no
  `entry_months` (required everywhere else); on the PCT route the form shows it disabled and `normalise` drops it.
- `roles`: non-empty subset of `RO|ISA|IPEA|SISA|DO`.
- `gate`: all three keys present, `null` until set; `approved_on` null or a date; set -> `approved_by` = `"Lina"` and
  `sheet` non-empty (audit trail). Office on only when `approved_on` set (Lina's review of `sheet`).
- Approved office -> `examples/<CODE>.json` must exist, non-empty.
- `competence` (only on `ISA-`, `IPEA-`, `SISA-` entries; absent = not restricted): `{ro: string[], isa?: string[],
  isa_excluded?: string[], isa_by_ro?: {RO: string[]}}`. `ro` = receiving Offices (`<CODE>` of `RO-<CODE>`, e.g. `US`, `IB`) whose filings may
  use the authority; `isa` = it acts only when one of these ISAs searched (`<CODE>` of `ISA-<CODE>`);
  `isa_excluded` = not when one of these searched; `isa_by_ro` = for these receiving Offices (each in `ro`), this list
  replaces `isa` (empty = none). Other lists non-empty; codes must be offices.json entries. Source = the
  entry's `guide_url` (PCT Applicant's Guide, Annexes C, E and SISA); optional `sources` (non-empty, source rules as
  fees) cite the exact Annex parts with `page_updated`. Language, quota and nationality limits not
  modelled: the form says so.

- `fee_note` (regional offices only): what the office's total leaves out; shown once the office is chosen.
- `member_states` (regional offices only): country codes the applicant chooses from where the office charges per state;
  scenario `member_states` {office: codes}; quantity measure `member_states` = those chosen, at least 1.

## fees/<CODE>.json, fees/intl/<ROLE>-<CODE>.json

`{office, timing?, rounding, fees: FeeRecord[], reductions: Reduction[], assumptions: string[]}`; file name = `office`
= an `offices.json` code; one file per code.

- `timing`: `{entry_months, entry_months_extended?, grant_after_months, grant_base?, examination_request_months?,
  examination_request_base?, sources, checked_on}`; month values whole, >= 0. `entry_months` from priority; `grant_after_months` from entry
  (PCT) or filing (direct), or with `grant_base: "examination_request"` (only value) from the examination request
  date below (offices publishing pendency from the request); `examination_request_months` from `examination_request_base`
  (`priority|filing|entry`, absent = `filing`; `entry` on direct route = `filing`); base only with months; no
  `examination_request_months` -> request at entry (PCT) or filing.
- `rounding`: `{<currency>: {step > 0, mode: "half_up"|"down"|"up", sources, checked_on}}`; every currency used in
  the file needs one.
- Unknown keys are rejected on every object (files, records, sources, examples).

### FeeRecord

`{id, stage, name, versions, quantity?, when?, due, payable?, payer_office?, credit?, credit_if?, credit_unless?,
credit_eligibility?, credit_cap?, priced_on?, sources, checked_on, held?}`;
no other keys. `id` unique in its file.

- `stage`: `international|filing|entry|search|examination|grant|renewal|validation|extension|other`.
- `versions`: `[{amount, currency, valid_from, valid_to?}]`, one timeline per currency (concurrent currencies
  allowed), ascending; `valid_to` inclusive; only the last of a currency may omit it; next `valid_from` > previous `valid_to`; gaps allowed.
- `quantity`: `{measure, over, upto?, block?}`; `n = count(measure)`; `billable = max(0, min(n, upto ?? n) - over)`;
  with `block`: `ceil(billable / block)`; `whole_blocks: true` (with `block` only): `floor(billable / block)`, a part block not charged. `measure`: one name or a non-empty list of distinct names (n = their
  counts summed, e.g. description pages + drawing sheets): `claims_total|claims_independent|
  claims_dependent|claims_multiple_dependent|pages_total|pages_description|sheets|drawings_sheets|priority_claims|states_designated|
  states_extension`. `claims_dependent` = `claims_total` - `claims_independent`. `over`, `upto` >= 0; `block` > 0. `priority_claims` = 0 where the office's application claims no priority (filing date = priority
  date: PCT first filing, priority lost, direct first office) and when a scenario lacks it.
- `when`: Condition; fee applies only when true. Scenario facts only: no `applicant.*` (an amount that depends on
  the applicant is a Reduction). `ep_states` / `ext_states` values (also in reduction eligibility) must be
  offices.json codes of kind `validation_state` / `extension_state`.
- `due`: `{base, months, day?}` or `{renewal_year, base, catch_up: "entry"|"grant"|"none", day?}`; `base`:
  `priority|filing|intl_filing|entry|grant|examination_request`. Renewal year N due at base + N-1 years; `catch_up`:
  a date before entry/grant moves to it (`none`: no move); `payable` splits renewal years by year start (grant year
  = before_grant office, EPC Art. 86(2)). `day`: `same` (default) or `month_end` = last day of the
  computed date's month (EP renewal: end of the anniversary month); `year_start` = 1 January of the computed date's year (SA); `day_before` = the day before (renewal: last day of the preceding patent year: SI, CY, ME); `month_end_before` = last day of the month holding the day before (BG). `months` whole, >= 0; `renewal_year` whole, >= 1.
- Fee due from `entry` -> `when` names the route (`entry_fees_name_their_route`): a direct filing has no entry, so split into a `pct` and a `direct` fee.
- `payable`: `before_grant|after_grant|grant_year_and_after|grant_calendar_year_and_after|always`; months dues: before_grant = due < grant,
  after_grant = due >= grant; renewal years: by year start (start <= grant = before_grant).
  `grant_year_and_after`: renewal_year dues only; the year whose period contains grant (start <= grant < next start)
  is due at grant, later years as after_grant; years ending on or before grant dropped (CN: the grant year's annual
  fee is paid at registration).
  `grant_calendar_year_and_after`: renewal_year dues only; year N = calendar year of base + N - 1; years before the
  grant's calendar year dropped, that year due at grant, later years at their start (MX Tarifa SEGUNDA).
- `payer_office`: `offices.json` code that collects the fee when not the file's office (e.g. RO collects ISA search fee);
  `RO` = the scenario's receiving Office.
- `credit`: `true` = amount credited back (refund or offset); subtracts from totals.
- `credit_if`: only with `credit: true`; a reduction id of the same file (need not list this fee in `applies_to`).
  Credit applies only when that reduction's eligibility holds for the scenario (same join, same facts); else the
  line is 0 with the reduction's refusal (`missing_fact`, `not_eligible`): missing facts never earn a credit.
  credit_if gates on the named reduction's eligibility only; stacking and amount checks on the target fee are not
  applied.
- `credit_unless`: only with `credit: true`; `{office, reduction}` = a reduction of any loaded file (e.g. `ISA-EP`).
  Credit applies only when that reduction is decided not eligible (same join, facts of that file); eligible -> 0,
  refused `not_eligible`; undecided -> 0 with its `missing_fact`. Use: a credit computed on a fee that reduction
  would lower.
- `credit_eligibility`: only with `credit: true`, not with `credit_if` or `credit_unless`;
  `{eligibility, join, facts_needed, explain}` as a reduction's (Condition over `facts.json` keys, `all|any|first`,
  every fact the condition reads listed in `facts_needed`). Credit applies only when the eligibility holds per `join`
  for the applicants entered; else the line is 0 with the refusal (`missing_fact`, `not_eligible`): missing facts never
  earn a credit. `when` still decides whether the line exists. Use: a credit whose beneficiaries are set by applicant
  facts (UP translation compensation).
- `credit_cap`: only with `credit: true`; non-empty list of other fee ids of the same file. The credit's size is
  capped at the sum of the listed fees' line amounts in the scenario (after reductions, same currency); the rest is
  not set against other fees. None of them has a line in the credit's currency -> no credit line (nothing to set it
  against). A capped line is marked `capped` (shown with a note; gate sheet too). Listed fees must not be credits. Use: a reduction that may exceed the fee it is taken from (EPO Guidelines A-X 9.5.2).
- `priced_on`: `intl_filing` = version picked by the international filing date instead of the due date (a credit
  on a fee paid then); direct route: due date.
- `sources`: non-empty `[{url, part, page_updated, amount?, currency?, valid_from?}]`; `amount` = amount that source
  states for version `valid_from` (omitted: fee has one version) in `currency` (omitted: the version's). Per version:
  its amount and every source amount for it in its currency must agree, else record must be `held`. Sources in
  another currency (e.g. Guide Annex C in USD vs Schedule in CHF) are not compared. A source amount matching no
  version (several versions, `valid_from` missing or unknown) fails, held or not.
- `checked_on`: date the record was last checked against its sources.
- `held`: `{reason}` (non-empty); held record stays out of totals until resolved.

### Condition

`{all: C[]} | {any: C[]} | {not: C} | {fact, <op>: value}`; `op` exactly one of `eq|in|gt|gte|lt|lte|contains`; `in`
takes a list; enum facts: `eq`/`in` values from `facts.json`.

### Reduction

`{id, applies_to, pct?, amount_versions?, eligibility, join, order, stacks, facts_needed, explain, sources,
checked_on}`; exactly one of `pct` (percent taken off), `amount_versions` (reduced amount payable, versions rules as
above), `payable_fraction: [numerator, denominator]` (integers; pay base * num / den, then rounding; exact for 1/3).

- `applies_to`: non-empty, fee ids of the same file; with `amount_versions`: exactly one fee, and each amount version
  lies inside one fee version of its currency (split at the fee's version boundaries). The reduced amount's version
  is picked by the date the fee's own version is (due date; intl filing for `priced_on`).
- `pct`: 0 to 100. Reduction ids unique within a file.
- `eligibility`: Condition. `join` combines applicants' results for applicant facts: `all` every applicant qualifies,
  `any` one does, `first` the first-named applicant alone decides; scenario facts are evaluated once.
- `order`: application order; `stacks`: combines with other reductions.
- `name` (optional): short readable label shown on savings lines (official term, e.g. "Micro entity reduction").
- Quantity fee: amount-type reductions act on the unit amount, then times quantity, then `pct`/`payable_fraction`
  on the line total, each step rounded. Its `pct`/`payable_fraction` reductions need `order` above every
  amount-type reduction on it.
- `facts_needed`: facts the user must supply; all in `facts.json`.

## examples/<CODE>.json

`[{id, title, scenario: Scenario, today, expected: {lines: [{fee_id, amount, currency}], total_by_currency}, worked,
author: "independent", checked_on}]`; `<CODE>` = an `offices.json` code. Worked by hand from the sources,
independently of the engine.

- Scenario applicant `name?`: shown in reduction explanations; absent -> `applicant <position>`.
- Scenario `iper_favourable?`: Chapter II report positive on all claims; only with `chapter2`; absent = unknown ->
  conditions on it false (e.g. US reduced national fees not applied).
- Scenario `intl_filing_date?`: PCT route only; on or after `priority_date`; absent = priority + `priority_months`;
  equal to `priority_date` = PCT first filing; after priority + `priority_months` + `priority_restoration_months` =
  priority lost (priority-based dates count from it); in between = priority kept, restoration assumed granted and
  recognised (assumption line, its fee not included). Before `priority_date` -> engine RangeError.
- Scenario `include_renewals?`: boolean; absent = true. false -> no line for a `stage: "renewal"` record (none in
  totals, flags or credit caps); `years_budgeted` still sets the dates of the other records.

## attorney/<CODE>.json

Published attorney and agent prices of one national or regional office: an estimate, never a fee record. `office`,
`figures[]`: `service` (drafting | entry | prosecution | grant | renewal), `unit` (what one price buys: case |
office_action | annuity | hour | claim; hour and claim are information only), `low`, `high` (null = a "from" price),
`currency`, `excludes_official_fees` (always true), `basis` (what the page says it covers, shown to visitors),
`country_of_firm` (optional, firm based elsewhere), `source` {`publisher`, `kind` (office = public body | university |
law_firm), `url`, `published` (null = undated), `checked_on`, `quote` (exact words holding the price)}. No usable price
for a service: no figure. Never converted, summed, averaged or copied from another country. Sources are outside
hosts.json, which authorises official fees only.

## reduction-guide.json

Per approved national or regional office, who gets lower fees, in plain words for visitors (`[]` = the office has no such
reduction): `saving`, `who`, and either `counts` (ids of that office's applicant reductions: the calculator applies them)
or `source` {`url`, `part`, `checked_on`} for a rule the calculator cannot check, so shows at the full fee.

## searching-authorities.json

Per `ISA-` entry (key = its code without `ISA-`), what visitors read when choosing: `languages`, optional
`earlier_search` (refund), `lower_fees`, `later` (savings in the national phase the fee files hold), `other`, `limits`
({receiving Office or `*`: text}), `sources`, `checked_on`. Source: PCT Applicant's Guide, Annex D.

## utility-schedules.json

Utility model fees by office code (Japan, South Korea, China: `utility-models.json`). `checked`, `from` (valid_from of plain
amounts), `countries`: `approved_on` (null = not offered), `currency`, `termYears`, `grantMonths` (assumed registration),
`catchUp` (renewal years before this date fall due then: `grant`, `start` = national entry or filing, `filing`, `none`),
`day`, `patentTiming` (true = the patent file's examination and grant dates), `sources`, `notes`, `fees`: `id`, `stage`,
`name`, `amount` (number, or versions), optional `currency`, `route`, `per` (a Quantity), `year`, `base`, `catch`,
`payable`, `due`.

## recheck.json

`{reminders: [{month?, text}], watch: [{url, why}]}`; read by `scripts/recheck.py` (monthly,
`.github/workflows/recheck.yml`), which dates every cited page and flags those newer than their records'
`page_updated` (changed / same / unknown / unreachable); people recheck the flagged records.

- `reminders`: `text` non-empty, printed in the report when the run's month = `month` (whole number 1-12); `month`
  absent = every month. For checks no page date shows (yearly figures, pages refusing automated fetches).
- `watch`: pages listed in every report for a look by hand (fee-change announcements); `url` https on an allowed host,
  each once; `why` non-empty.
