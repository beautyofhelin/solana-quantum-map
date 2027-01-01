# Solana Quantum Map

![The galaxy assembling, then the Quantum Storm illustration](hero.gif)

A living star map of Solana’s improvement proposals (SIMDs): every SIMD is a star, and the light of that star is the document’s real status.

The public site is [https://beautyofhelin.github.io/solana-quantum-map/](https://beautyofhelin.github.io/solana-quantum-map/).

This is an independent community project. It is not affiliated with or endorsed by the Solana Foundation. A proposal in the source repository is not automatically accepted, implemented, or live on Solana.

## What it shows

The map contains every markdown proposal in [`proposals/`](https://github.com/solana-foundation/solana-improvement-documents/tree/main/proposals) plus proposal files that exist only in open pull requests. Open pull requests sit on an outer track and are drawn as open diamonds, so they cannot be mistaken for documents already merged into the repository.

The quantum constellation links proposals whose main subject is post-quantum security or signatures. Each proposal's status, and whether it is still an open pull request, come from the current snapshot. When a status changes or a pull request is merged, the star, card, shield and storm captions update to match.

Click a star to see the links that document actually states. The front matter fields `supersedes`, `superseded-by` and `extends`, plus any Dependencies section, are drawn as declared links. A SIMD number that only appears in the prose is listed as a mention. The map does not infer a dependency that the document does not state.

**Recent changes** lists new proposals, status changes, and merges from the source repository git history, plus proposal files that are still open pull requests. Each entry has a date and a link to the commit or pull request. The view can show the last 7, 30, or 90 days. Stars with a change in that window pulse, unless the device asks for reduced motion.

**Quantum trail** is a sourced reading of the three constellation documents. It shows what each proposal would change, its current document status, and sentences from that document about what is still open or required, with a link to the section. It does not calculate a readiness score, percentage, or date.

- **SIMD-0759**, Typed Transaction Signers. It proposes ML-DSA-44 as the first extra signature scheme for transactions.
- **SIMD-0772**, Post-Quantum Consensus Safety. It proposes an optional ML-DSA-44 finality signal for Alpenglow.
- **SIMD-0791**. It proposes a 12 KiB transaction limit and says that limit leaves room for one ML-DSA-44 signature.

Nearby proposals that mention lattices, cryptography, or larger transactions were read and left out when the document itself is not a post-quantum security or signature proposal. The reasons are recorded in `data/quantum.json`.

**Quantum Storm** is a labeled illustration. The galaxy darkens, a black hole bends the starlight, the quantum stars ignite with their SIMD numbers, and a shield forms. A shield segment is solid only when that proposal’s document status is Activated and the proposal is no longer an open pull request. Otherwise the segment stays broken and translucent. The scene does not mean Solana is under attack, already quantum-safe, or that these proposals are live.

The legend shows how many proposals sit under each status. Each star card also lists that proposal’s recorded history from the same data: when it was added, each status change, and a link to the commit or pull request.

Each card also draws a dependency map: the documents it builds on and the documents that build on it, up to two steps in each direction. It uses only declared links (depends on, extends, replaces), never text mentions, so you can trace, for example, which proposals stack on Alpenglow. Select any box in the map to jump to that proposal. Hover over or focus a box to highlight its exact links and their types. When a row has more than nine documents, select the “+N more” button below it to show the rest.

## Afterglow panel

**Afterglow** is an optional add-on published by Blueshift. Validators that join it add a quantum-safe (Falcon-512) signature to regular checkpoints of Solana’s history. The **Afterglow** button, next to Quantum trail, opens a panel that shows the current state of that system. The panel can be linked directly with [?panel=afterglow](https://beautyofhelin.github.io/solana-quantum-map/?panel=afterglow), and the **Copy link to this panel** button copies that address.

What it shows:

- One plain sentence on what Afterglow is, and that it is optional, experimental and unaudited.
- Whether any checkpoint has been finalized on the selected network. When one has, it shows the slot, the block time, how many validators signed, the share of stake that signed, and the locked share separately.
- Progress toward the 60% stake needed for a checkpoint: how many validators have registered a key, their share of stake, and the locked share.
- The registered validators, earliest first, with the registration slot and its block time when the public RPC can still provide it.
- Signatures that are still being collected and are not final.
- A separate **Test networks** tab for devnet, testnet and edgenet. Test activity is never mixed into the mainnet view.

Data sources: Blueshift’s public read-only index (mainnet.afterglow.blueshift.gg/api and the matching test-network hosts) for registrations, stake shares, checkpoints and pending signatures, plus a direct read of Afterglow’s onchain “Latest” account through public Solana RPC endpoints that need no key: Publicnode, Tatum and Pocket Network on mainnet, the public Solana devnet RPC and Tatum on devnet, and the public Solana testnet RPC on testnet. If one endpoint is rate-limited, refuses the request or times out, the next one is tried, and an endpoint that failed is left alone for a while. The panel keeps the last good result for the browser tab, so reopening it shows that result straight away, marked “Cached … ago” until a fresh check finishes. A small badge at the top says Live, Cached … ago, or Unavailable. The page also reads the finalized epoch from that RPC to notice when the index is still reporting the previous epoch. No key or wallet is used.

Limits:

- The page compares the index with the onchain record, but it does not re-check the Falcon-512 signatures itself.
- Blueshift’s index is a third-party service. If it and the RPC both fail, the panel says “Data unavailable” and gives the last successful update time instead of showing zeros. If a refresh fails after data has loaded, the last good data stays visible with a note.
- The panel refreshes every 20 seconds only while it is open and the browser tab is visible.
- Edgenet has no public RPC that this page reads, so its view relies on Blueshift’s index.
- Afterglow is separate from Solana’s consensus: Alpenglow does not wait for it, and it does not replace Solana’s planned post-quantum upgrade.

## Visual language

- Distance from the center is time. Older proposals sit nearer the core; newer ones sit farther out.
- The two spiral arms are only a layout. They do not encode a technical category.
- The dense arm particles, dust lanes, core glow, and background nebula are decorative. They are not proposals. Proposal stars are larger, use the legend colors, and stay distinct from that decoration.
- Color and brightness follow status: Idea and Draft are copper, Review is gold, Accepted and Activated are pale starlight, Implemented is cooler white, Stagnant and Withdrawn are dim, Living documents are warm parchment.
- Activated stars carry a short diffraction cross. Other statuses do not.
- Open pull requests are hollow diamonds on the outer track.
- Meta proposals sit slightly above the galactic plane.
- Quantum members are marked and can be linked. In the storm, each proposal owns one arc of the shield. A finished, activated proposal would draw a solid arc. Idea, Draft, and an open pull request draw shorter, more translucent pieces, and the open pull request is the faintest. The gaps are the unfinished work.

## Sound

Sound is off until you turn it on. Each proposal has a pentatonic note derived from its SIMD number. Status changes the tone and length. Open pull requests use a thinner, quieter tone. The time machine plays those notes in date order. Mute is the same control, or the `m` key.

## Use

- Drag to orbit, scroll to zoom, click a star to open its card.
- Search by number, title, or author. Press `/` to focus search.
- The legend filters by status.
- Play or scrub the time machine to replay proposals by creation date.
- `q` focuses the quantum constellation. `c` opens recent changes. `t` opens the quantum trail. `h` hides the interface. `l` opens the list. `Esc` closes a card, a panel, or the storm. Space plays or pauses the time machine.
- If WebGL is unavailable, the list view still works.
- Each star has a link, for example `?simd=0772`. The Afterglow panel has a link too: `?panel=afterglow`.
- `a` opens or closes the Afterglow panel.
- Open **History** (`y` key, or `?panel=timeline`) to follow proposal documents through time. The stacked chart reconstructs document statuses from GitHub history, and each proposal has a track from its written date into the repository. Filter by text, post-quantum scope, author, year written, current location and status on the selected date. Pin a date to see what changed between that date and another, download the filtered proposals as CSV, or copy a link to the current view.
- Compare two proposals side by side: open a star card and choose "Compare with another proposal", or use a link such as `?compare=SIMD-0326,SIMD-0384`. The view shows status, authors, dates, declared links, direct and shared links, and the recorded GitHub history of both proposals on one timeline.

## Data

A snapshot is committed in `public/data/galaxy.json`, so the site works without a network call. `npm run refresh` downloads the public repository tarball and the open pull request list. No API token is required.

When the site is open, it asks GitHub whether `main` contains a newer committed snapshot. The open page uses that copy when it passes the same checks as a refresh. If GitHub cannot be reached, or the remote file is missing, empty, or broken, the page keeps the copy that was built with the site. The page also keeps the built-in copy if the remote snapshot contains fewer than 85% of the built-in proposals or fewer than 90% of the built-in repository proposals (both minimums are rounded up). The page is designed not to draw an empty map.

The source repository does not publish a license file for the proposal documents. GitHub reports no repository license. This project does not republish those documents. Cards use short summaries written from the source text and link to the original. The tooling `package.json` in that repository declares ISC; that declaration is not treated as a license for the proposal texts.

If a new proposal has no written explanation yet, the card falls back to the document’s own summary, or says that the summary is missing.

The date of the snapshot is shown in the footer.

## Feeds

The same recent-change history is published as static files:

- JSON: [`public/data/changes-feed.json`](public/data/changes-feed.json), with the full history in [`public/data/changes.json`](public/data/changes.json)
- Atom: [`public/feed.xml`](public/feed.xml)

Each item links to the source commit or pull request, and to the matching star on [the public site](https://beautyofhelin.github.io/solana-quantum-map/). The site address is set in `data/site.json`.

## Opening

A new visit shows a short opening note for five seconds. Skip dismisses it immediately. If the device asks for reduced motion, the note does not animate and the galaxy does not play its opening camera move.

## How this stays up to date

A GitHub Actions workflow checks the source repository once a day, and it can also be started by hand from the Actions tab. It downloads the public proposal files, rebuilds the snapshot, and runs the tests. It commits only when the proposal data actually changed. It uses the repository’s built-in GitHub token. It does not need extra secrets or a paid service.

A push to `main` runs the GitHub Pages workflow, which tests, builds, and deploys the site. A push made by the daily refresh uses the repository token, and that kind of push does not start other workflows, so the refresh starts the Pages workflow itself after it commits new data. If the refresh fails, it does not deploy, and the last good site stays up.

The open page also reads the validated snapshot from `main` when it loads, so a visitor can see newer proposal data even before the next deploy finishes. The JSON and Atom files on the site update when the Pages workflow deploys again.

If the source cannot be reached, GitHub refuses the public request, the file format changes, the git history cannot be read, or the number of proposals drops sharply, the workflow fails and leaves the last good snapshot in place. The workflow is designed not to publish an empty or partial map. The change history is extended with new entries. Earlier entries are kept.

New proposals appear on their own. If nobody has written a short explanation yet, the card uses the document’s own summary, or says that the summary is missing. A new proposal does not join the quantum constellation automatically. The workflow lists possible candidates in its run summary so a person can review them.

GitHub can pause scheduled workflows in a public repository after a long period with no repository activity. If the daily refresh stops, open the repository’s Actions tab, open “Refresh proposal snapshot”, and choose Enable workflow. A manual run is available from the same page.

## Run

```bash
npm install
npm test
npm run dev
```

`npm run build` writes a static site to `dist/`. The build is served under `/solana-quantum-map/`.

To host your own copy, turn GitHub Pages on once: in the repository settings, open Pages and set the source to GitHub Actions.

## Contact

Questions or corrections: open an issue, or write to beautyofhelin@gmail.com.

## Credits

Proposal documents: [solana-foundation/solana-improvement-documents](https://github.com/solana-foundation/solana-improvement-documents).

Fonts: Fraunces and Source Sans 3, served locally.

Code in this repository is MIT licensed. See `LICENSE`.
