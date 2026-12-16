// Fab probe for Free Game Claimer 4.4, pasted by hand into DevTools on https://www.fab.com.
// Use it only signed in to the TEST account: it claims one permanently free asset (every licence priced 0) into
// that account's library, with at most one add-to-library POST. Everything else it does is read-only: Fab's search,
// listings and listings-states. It prints a JSON summary and copies it to the clipboard. The summary holds no secret:
// cookie names but no values, no CSRF token, no account name or email.
(async () => {
    // A limited-time free asset (16 Dec 2026): only read through listings-states, never claimed.
    const FROSTSCAPE_UID = "d998e898-995e-4287-a765-7f60df233438";
    const SEARCH_URLS = ["/i/listings/search?is_free=1", "/i/listings/search?is_free=true"];
    const MAX_DETAIL_CHECKS = 8;
    const MAX_CANDIDATES = 4;
    const PAUSE_MS = 600;
    const CONFIRM_WAIT_MS = 1500;
    const UID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const OFFER_ID_RE = /^[0-9a-f]{32}$/;
    const ERROR_FIELDS = ["code", "detail", "error", "errorCode", "message", "type"];

    // Chrome's console takes copy() away once the pasted code's synchronous start ends, so keep it before any await.
    const copyToClipboard = typeof copy === "function" ? copy : null;

    class Stop extends Error {}
    const stop = (reason) => {
        throw new Stop(reason);
    };
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const summary = {
        probe: "fabProbe",
        at: new Date().toISOString(),
        userAgent: navigator.userAgent,
        page: location.origin + location.pathname,
    };

    function finish(result) {
        summary.result = result;
        const text = JSON.stringify(summary, null, 2);
        console.log(text);
        try {
            if (copyToClipboard) copyToClipboard(text);
            else console.log("copy() is not available here: copy the JSON above by hand.");
        } catch {
            console.log("Copying failed: copy the JSON above by hand.");
        }
        return summary;
    }

    async function request(path, init = {}) {
        let result;
        try {
            const response = await fetch(path, {
                ...init,
                credentials: "same-origin",
                headers: { accept: "application/json", ...init.headers },
            });
            const text = await response.text();
            let json;
            try {
                json = JSON.parse(text);
            } catch {
                json = undefined;
            }
            result = {
                status: response.status,
                contentType: response.headers.get("content-type"),
                cfMitigated: response.headers.get("cf-mitigated"),
                json,
                length: text.length,
            };
        } catch (error) {
            result = { status: 0, error: String((error && error.message) || error) };
        }
        if (result.cfMitigated || result.status === 401) {
            summary.stoppedAt = { path, ...shape(result), errorFields: errorFields(result) };
            stop(result.cfMitigated ? `stopped: Cloudflare (${result.cfMitigated})` : "stopped: 401 (signed out?)");
        }
        return result;
    }

    function shape(r) {
        let body;
        if (r.json === undefined) body = `not JSON, ${r.length ?? 0} chars`;
        else if (Array.isArray(r.json)) {
            const first = r.json[0];
            body = { arrayLength: r.json.length, itemKeys: first && typeof first === "object" ? Object.keys(first) : [] };
        } else if (r.json && typeof r.json === "object") body = { keys: Object.keys(r.json) };
        else body = typeof r.json;
        return {
            status: r.status,
            contentType: r.contentType ?? null,
            cfMitigated: r.cfMitigated ?? null,
            body,
            ...(r.error ? { error: r.error } : {}),
        };
    }

    // An error answer's short fields, scrubbed, so a terms answer can be told apart without printing account data.
    function errorFields(r) {
        if ((r.status >= 200 && r.status < 300) || !r.json || typeof r.json !== "object" || Array.isArray(r.json)) return null;
        const scrub = (value) =>
            String(value).replace(/\S+@\S+/g, "<email>").replace(/[A-Za-z0-9_-]{24,}/g, "<long id>").slice(0, 160);
        return Object.fromEntries(
            ERROR_FIELDS.filter((key) => ["string", "number", "boolean"].includes(typeof r.json[key])).map((key) => [
                key,
                scrub(r.json[key]),
            ]),
        );
    }

    // A permanently free licence reads price 0 with discountedPrice null (no discount, seen 16 Dec 2026). A
    // limited-time one reads a non-zero price with discountedPrice 0, so requiring price 0 leaves it out.
    function costsNothing(licence) {
        const tier = licence && licence.priceTier;
        if (!tier || typeof tier !== "object") return false;
        return tier.price === 0 && (tier.discountedPrice === 0 || tier.discountedPrice === null);
    }

    const isFreeForGood = (listing) =>
        Array.isArray(listing && listing.licenses) && listing.licenses.length > 0 && listing.licenses.every(costsNothing);

    function licenceText(listing) {
        const licences = Array.isArray(listing && listing.licenses) ? listing.licenses : [];
        return licences.map((licence) => {
            const tier = licence && typeof licence.priceTier === "object" && licence.priceTier ? licence.priceTier : {};
            const currency = tier.currencyCode ?? "";
            return `${licence && licence.slug}: price ${tier.price}, discounted ${tier.discountedPrice} ${currency}`.trim();
        });
    }

    const listingRow = (uid, r, listing) => ({
        uid,
        status: r.status,
        title: listing ? listing.title : null,
        licences: licenceText(listing),
    });

    async function readListing(uid) {
        const r = await request(`/i/listings/${uid}`);
        const listing = r.status === 200 && r.json && r.json.uid === uid ? r.json : null;
        return { r, listing };
    }

    const statesUrl = (uids) => "/i/users/me/listings-states?" + uids.map((uid) => `listing_ids=${uid}`).join("&");

    function statesItems(json) {
        if (Array.isArray(json)) return json;
        if (json && Array.isArray(json.results)) return json.results;
        return null;
    }

    // Asks for the limited-time asset and the candidates together; returns the first candidate not yet acquired.
    async function firstNotAcquired(uids) {
        const r = await request(statesUrl([FROSTSCAPE_UID, ...uids]));
        const items = statesItems(r.json);
        const acquired = Object.fromEntries(
            (items || []).filter((item) => item && typeof item.uid === "string").map((item) => [item.uid, item.acquired]),
        );
        summary.statesBefore.push({ askedFor: uids.length + 1, ...shape(r), acquired });
        if (r.status !== 200 || !items) stop("stopped: listings-states answered unexpectedly");
        await sleep(PAUSE_MS);
        return uids.find((uid) => acquired[uid] === false) ?? null;
    }

    async function findByPrompt() {
        const answer = prompt(
            "Search found no permanently free asset to claim. " +
                "Paste the listing uid (from its address) of a permanently free Fab asset, or cancel:",
        );
        const uid = (answer || "").trim().toLowerCase();
        if (!UID_RE.test(uid)) stop("stopped: no permanently free asset found and no valid uid given");
        summary.promptedUid = uid;
        const { r, listing } = await readListing(uid);
        summary.checked.push(listingRow(uid, r, listing));
        if (!listing) stop(`stopped: listing ${uid} answered ${r.status}`);
        if (!isFreeForGood(listing)) stop("refused: priced");
        await sleep(PAUSE_MS);
        const chosen = await firstNotAcquired([uid]);
        if (!chosen) stop("stopped: that asset is in the library already, or listings-states did not say");
        return chosen;
    }

    async function run() {
        if (location.hostname !== "www.fab.com") stop("stopped: open https://www.fab.com first");

        const cookies = document.cookie
            .split(";")
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => {
                const at = part.indexOf("=");
                return at < 0 ? { name: part, value: "" } : { name: part.slice(0, at), value: part.slice(at + 1) };
            });
        summary.cookieNames = cookies.map((cookie) => cookie.name);
        const csrf = cookies.find((cookie) => cookie.name === "fab_csrftoken");
        summary.csrfCookie = !csrf ? "fab_csrftoken missing" : csrf.value ? "fab_csrftoken present" : "fab_csrftoken empty";

        summary.search = [];
        let candidateUids = [];
        for (const url of SEARCH_URLS) {
            const r = await request(url);
            const results = r.json && Array.isArray(r.json.results) ? r.json.results : [];
            const uids = [...new Set(results.map((item) => item && item.uid))].filter(
                (uid) => typeof uid === "string" && UID_RE.test(uid) && uid !== FROSTSCAPE_UID,
            );
            summary.search.push({ url, ...shape(r), uids: uids.length });
            await sleep(PAUSE_MS);
            if (r.status === 200 && uids.length > 0) {
                summary.searchUsed = url;
                candidateUids = uids;
                break;
            }
        }

        // Search results carry each licence's price tier only as an id, so each candidate's own listing is read.
        summary.checked = [];
        const freeUids = [];
        for (const uid of candidateUids.slice(0, MAX_DETAIL_CHECKS)) {
            if (freeUids.length >= MAX_CANDIDATES) break;
            const { r, listing } = await readListing(uid);
            const usable = !!listing && isFreeForGood(listing) && listing.availableInEurope !== false;
            summary.checked.push({ ...listingRow(uid, r, listing), usable });
            if (usable) freeUids.push(uid);
            await sleep(PAUSE_MS);
        }

        summary.statesBefore = [];
        const fromSearch = freeUids.length > 0 ? await firstNotAcquired(freeUids) : null;
        const chosenUid = fromSearch ?? (await findByPrompt());
        summary.chosen = { uid: chosenUid, acquiredBefore: false };

        const again = await readListing(chosenUid);
        summary.recheck = listingRow(chosenUid, again.r, again.listing);
        if (!again.listing) stop("stopped: the listing's re-fetch answered unexpectedly");
        if (!isFreeForGood(again.listing)) stop("refused: priced");

        const licences = again.listing.licenses;
        const licence = licences.find((item) => item.slug === "professional") ?? licences[0];
        const offerId = licence.offerId;
        if (!UID_RE.test(chosenUid)) stop("stopped: the chosen uid is not a uuid");
        if (typeof offerId !== "string" || !OFFER_ID_RE.test(offerId)) {
            stop("stopped: the licence's offerId is not 32 hex characters");
        }
        if (!csrf || !csrf.value) stop("stopped: no fab_csrftoken cookie to send");
        await sleep(PAUSE_MS);

        const posted = await request(`/i/listings/${chosenUid}/add-to-library`, {
            method: "POST",
            headers: { "x-csrftoken": csrf.value, "x-requested-with": "XMLHttpRequest" },
            body: new URLSearchParams({ offer_id: offerId }),
        });
        summary.post = { licence: licence.slug, ...shape(posted), errorFields: errorFields(posted) };

        await sleep(CONFIRM_WAIT_MS);
        const after = await request(statesUrl([chosenUid]));
        const entry = (statesItems(after.json) || []).find((item) => item && item.uid === chosenUid);
        summary.statesAfter = shape(after);
        summary.chosen.acquiredAfter = entry ? entry.acquired : "not in the answer";

        const postOk = posted.status >= 200 && posted.status < 300;
        return finish(postOk && entry && entry.acquired === true ? "claimed" : `posted ${posted.status}, not confirmed`);
    }

    try {
        return await run();
    } catch (error) {
        return finish(error instanceof Stop ? error.message : `stopped: error ${String((error && error.message) || error)}`);
    }
})();
