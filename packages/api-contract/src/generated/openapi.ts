/**
 * Generated from packages/api-contract/openapi.yaml by openapi-typescript.
 * Do not edit: change openapi.yaml and run `npm run contract:generate`.
 */

export interface paths {
    "/health/live": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Liveness probe
         * @description The process is up. Checks no dependencies.
         */
        get: operations["getLiveness"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/health/ready": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Readiness probe
         * @description The process can serve traffic (the database answers). Never includes error details.
         */
        get: operations["getReadiness"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/account": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Delete my account
         * @description In-app account deletion (App Store Review Guideline 5.1.1(v)). Deletes the signed-in
         *     person and, when they own their account, the account with all of its data: items,
         *     photos, listing records, sales, and history. Live listings themselves stay on the
         *     marketplaces.
         *
         *     A success means the deletion is committed and final: the data is gone, and the bearer
         *     token stops working at once (any other token issued before the deletion too). Listora
         *     then finishes on its own, whether or not the app is still running: it deletes the
         *     person from the sign-in provider, so they cannot sign in to the deleted account again,
         *     and asks each connected marketplace to revoke its access, retrying for up to 7 days.
         *     Until the sign-in provider has deleted the person, signing in again is refused; after
         *     that, it creates a new, empty account.
         *
         *     Any error, including a retryable `500` or `503`, means nothing was deleted; retry with
         *     the same token. A retry after a lost success response gets `401 unauthenticated`, which
         *     means the account is gone.
         *
         *     `marketplaceAccess` reports each API marketplace connection honestly, by marketplace and
         *     the seller's name there: `revoked` is true only when the marketplace had confirmed it
         *     before the deletion. Every entry with `revoked: false` names a marketplace whose access
         *     the user must revoke manually: Listora keeps asking that marketplace (it keeps the
         *     encrypted tokens only for that, and deletes them once the marketplace confirms or after
         *     7 days), but the app cannot learn the outcome, so it lists these marketplaces and tells
         *     the user to remove Listora in each one's connected-apps settings.
         */
        delete: operations["deleteAccount"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/account/profile": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get my profile
         * @description What Settings shows about the signed-in person: their email from the sign-in provider
         *     (read-only), the name they go by, and the business they sell as. A name absent from the
         *     response was never entered (or was cleared).
         */
        get: operations["getProfile"];
        /**
         * Replace my profile
         * @description Saves the person's name and the account's business name. The body replaces both: a name
         *     left out is cleared. The server trims each name; one that is blank after trimming is
         *     `422 validation_failed`. The email cannot be changed here. The business name belongs to
         *     the account, so a member who is not its owner or an admin gets `403 forbidden`.
         */
        put: operations["replaceProfile"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/account/description-style": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get my listing layout
         * @description The seller's listing layout: how the item analysis writes the account's listing copy on
         *     Depop, Poshmark, and Vinted. An account that never saved its own layout gets Listora's
         *     default, which is used on Depop and Poshmark, with `depopIsDefault` true, so Settings can
         *     show it as the starting point.
         */
        get: operations["getDescriptionStyle"];
        /**
         * Replace my listing layout
         * @description Saves the seller's own layout, which the item analyses requested from then on follow on
         *     Depop, Poshmark, and Vinted (analyses already made keep their copy). A layout left out goes
         *     back to Listora's default. The server trims the text; one that is blank after trimming is
         *     `422 validation_failed`. The layout belongs to the account, so a member who is not its
         *     owner or an admin gets `403 forbidden`.
         */
        put: operations["replaceDescriptionStyle"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List items
         * @description Newest added first, or in the `sort` order. Filters combine with AND, and the sort applies
         *     to the items they leave. A list held to an owner (`ownership` or `clientId`) is that
         *     owner's page: in the pages' orders it keeps what is still for sale above what sold
         *     (`ItemSort`). A cursor continues only the list it was issued for; with another `sort`, or
         *     for an owner's page where it was issued for every owner's items, it is `400`. `until`
         *     ends the answer at a place the list answered with before, and `includeTotal` adds how
         *     many items there are in all.
         */
        get: operations["listItems"];
        put?: never;
        /**
         * Create an item
         * @description Creates a `draft` item and allocates its SKU (for example `AJ-000184`) in the same
         *     transaction. Every detail is optional so a draft can be created before analysis.
         *     With an `owner` that is a client, the item also takes that client's next code (`JR044`).
         *     With a `creationKey` an item of the account already has, it creates nothing and answers
         *     that item (`ItemCreate.creationKey`).
         */
        post: operations["createItem"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        /**
         * Get an item
         * @description The item with its photos and per-marketplace listings.
         */
        get: operations["getItem"];
        /**
         * Replace an item's details
         * @description Full replacement of the user-editable `details`: a property left out is cleared.
         *     `expectedVersion` must equal the item's current `version`, otherwise the server
         *     answers `409 version_conflict` and the client refetches. Changing details never
         *     changes a live marketplace listing; use the listing actions for that.
         */
        put: operations["replaceItem"];
        post?: never;
        /**
         * Delete an item
         * @description Deletes the item from Listora with its listings; nothing changes on a marketplace. The
         *     history of what was done on the marketplaces is kept for the owner, and no seller view
         *     serves it. A listing that is not live (`draft`, `ended`, or `sold`) never stops it. One
         *     that may be live (any other status) does, with `409 invalid_state_transition` naming the
         *     marketplaces, unless `leaveListings` is `true`: the seller either ends those listings first
         *     or removes the item from Listora only. Also `409` while a change to one of its listings is
         *     still in flight (queued, running, retrying, or verifying), and for an item that was sold,
         *     whose sale records are kept (archive it instead). The SKU is never reused.
         */
        delete: operations["deleteItem"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/changes": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        /**
         * Wait for a change to an item's marketplace work
         * @description While a change to the item's listings runs or waits (for the phone, a retry, a read-back),
         *     the item screen waits here instead of reading the item on a timer: the answer comes as
         *     soon as one of the item's operations changes, with `changed`, or once `waitSeconds` passed
         *     with none. Pass the `token` of the previous answer as `after`; without it (the first
         *     wait) the answer is immediate, with `changed` true, so the screen reads the item once
         *     more after starting to follow it. It only reads.
         */
        get: operations["waitForItemChange"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/skus/{sku}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description The item's SKU, for example `AJ-000184` (from a scanned label). */
                sku: components["schemas"]["Sku"];
            };
            cookie?: never;
        };
        /** Look up an item by SKU */
        get: operations["getItemBySku"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/upload-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start a photo upload session
         * @description Returns one pre-signed upload target per file. The client sends each file's bytes
         *     with the given method, URL, and headers (directly to object storage; background
         *     uploads are fine), then attaches each uploaded file to an item with `addItemPhoto`.
         *     Clients resize to at most 2048 px on the long edge, encode JPEG, and strip GPS before
         *     uploading. Upload targets expire after 15 minutes (`getUploadSession` returns fresh
         *     ones) and the session after 24 hours; files must be attached before it expires.
         */
        post: operations["createUploadSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/upload-sessions/{sessionId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                sessionId: components["parameters"]["SessionId"];
            };
            cookie?: never;
        };
        /**
         * Get an upload session
         * @description Used to resume after an app relaunch: shows which files the server already has, and
         *     returns fresh upload targets for files still `pending`.
         */
        get: operations["getUploadSession"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/photos": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Attach an uploaded file to an item as a photo
         * @description The server checks that the file's bytes arrived and match the declared size and
         *     SHA-256 (`409 upload_incomplete` if not), then creates the photo in `processing`
         *     while it derives the thumbnail, AI, and listing images.
         */
        post: operations["addItemPhoto"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/photo-order": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Reorder an item's photos
         * @description `photoIds` must list every photo of the item exactly once; the first is the cover.
         */
        put: operations["reorderItemPhotos"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/photos/{photoId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
                photoId: components["parameters"]["PhotoId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Remove a photo from an item */
        delete: operations["deleteItemPhoto"];
        options?: never;
        head?: never;
        /** Change a photo's role */
        patch: operations["updateItemPhoto"];
        trace?: never;
    };
    "/v1/items/{itemId}/analyses": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Analyze the item's current photos
         * @description Starts the default ("fast") analysis of the item's current photo set. Analysis runs
         *     once per item and photo set: when an analysis of the same photo-set hash exists, it is
         *     returned instead of running (and paying for) a new one; a `failed` one is queued again,
         *     since asking again is how a failure is retried. Poll `getAnalysis` until `status` is
         *     `completed` or `failed`. The photo set is every photo of the item, so all of them must
         *     be `ready`: `409 invalid_state_transition` when the item has no photos or one is still
         *     `processing` or `failed` (remove or replace it first). Refused before anything is
         *     queued: `402 quota_exceeded` when the plan's AI items for the month are used up,
         *     `429 ai_budget_exceeded` when the account's daily AI budget is used up, and
         *     `503 service_unavailable` while AI is switched off.
         */
        post: operations["startItemAnalysis"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/analyses/{analysisId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                analysisId: components["parameters"]["AnalysisId"];
            };
            cookie?: never;
        };
        /** Get an analysis */
        get: operations["getAnalysis"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/analyses/{analysisId}/escalate": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                analysisId: components["parameters"]["AnalysisId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Identify harder (premium analysis)
         * @description Runs the premium identification on the same photos plus the first result. Counts
         *     against the plan's premium quota (`402 quota_exceeded` when used up). Repeating the
         *     request for the same analysis returns the existing premium analysis, or queues it
         *     again when it `failed`. The server also starts it on its own when a fast analysis
         *     needs it (`needsEscalation`) and the quota allows; the fast analysis then names it in
         *     `escalationAnalysisId`. `409 invalid_state_transition` until the analysis has
         *     `completed`, and for an analysis that is already `premium`. `429 ai_budget_exceeded`
         *     and `503 service_unavailable` as for `startItemAnalysis`.
         */
        post: operations["escalateAnalysis"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/analyses/{analysisId}/apply": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                analysisId: components["parameters"]["AnalysisId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Fill the item's details from an analysis
         * @description Copies the completed analysis's proposed details into its item and records it as the
         *     item's `acceptedAnalysisId`. Each copied detail takes the analysis's provenance (`ai`,
         *     `ocr`, or `barcode`) in `fieldProvenance`. Details the user entered or edited
         *     (provenance `user`) are never overwritten, and a detail the analysis did not find is
         *     left as it is. `expectedVersion` must equal the item's current `version`
         *     (`409 version_conflict` otherwise); `409 invalid_state_transition` until the analysis
         *     has `completed`. Never calls AI.
         */
        post: operations["applyAnalysis"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/item-batches": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start a batch
         * @description Starts an empty batch: the items of one haul, photographed in one session. Add one item
         *     per physical item with `addItemBatchItem`, attach its photos as for any item, then
         *     `submitItemBatchItem`: the server starts its analysis once the photos are processed.
         */
        post: operations["createItemBatch"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/item-batches/{batchId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batchId: components["parameters"]["BatchId"];
            };
            cookie?: never;
        };
        /**
         * Get a batch
         * @description The batch's items in haul order, each with where it is (`state` and the server's
         *     `statusDisplay`), and how many are in each state. Poll it while items upload and
         *     analyze; every state comes from the items, photos, and analyses themselves.
         */
        get: operations["getItemBatch"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/item-batches/{batchId}/items": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batchId: components["parameters"]["BatchId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Add an item to a batch
         * @description Creates a `draft` item (with its SKU) at `position` in the batch. A position the batch
         *     already has answers `200` with that item instead of creating another, so an app that
         *     submits its batch again, even after the Idempotency-Key has expired, never creates an
         *     item twice.
         */
        post: operations["addItemBatchItem"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/item-batches/{batchId}/items/{itemId}/submit": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batchId: components["parameters"]["BatchId"];
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Analyze a batch item once its photos are ready
         * @description Says the app has attached all `photoCount` photos of the item. The server starts the
         *     item's analysis as soon as they are processed, under the same rules as
         *     `startItemAnalysis`: an existing analysis of the photo set is kept, a failed one is
         *     queued again, and the AI guards are checked first. A refusal (the daily AI budget, the
         *     plan's quota, AI switched off) shows on the item as a `failed` state with its reason
         *     instead of an error here. Submitting again is the item's Retry. `409
         *     invalid_state_transition` when the item does not have `photoCount` photos yet.
         */
        post: operations["submitItemBatchItem"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/item-batches/{batchId}/interaction": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batchId: components["parameters"]["BatchId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Record the seller's interaction with a batch
         * @description Replaces the interaction the app measured for the batch (from its first photo to its
         *     last saved item) and each item's share of it. An item left out has none. `422` when an
         *     `itemId` is not an item of the batch.
         */
        put: operations["replaceItemBatchInteraction"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/hauls": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List hauls
         * @description Newest first, so the cost screen offers the haul of the trip the seller is on.
         */
        get: operations["listHauls"];
        put?: never;
        /**
         * Create a haul
         * @description Records a haul's total and how many items it had, with `itemIds` joining it at once
         *     (each then costs its share). An `itemCount` below the number of `itemIds` is raised to
         *     it. An item id that is not an item of this account is `422` with a `fieldErrors` entry.
         */
        post: operations["createHaul"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/hauls/{haulId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                haulId: components["parameters"]["HaulId"];
            };
            cookie?: never;
        };
        /** Get a haul */
        get: operations["getHaul"];
        /**
         * Change a haul's total or count
         * @description Fixes the haul's total, count, date, or place; every item in it gets its new share (and
         *     a new `version`). An `itemCount` below `itemsAdded` is `422`.
         */
        put: operations["replaceHaul"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/hauls/{haulId}/items": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                haulId: components["parameters"]["HaulId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Add items to a haul
         * @description The items join the haul after the ones already in it, and every item in it gets its new
         *     share. When the haul's count is reached, each new item adds one to it.
         */
        post: operations["addHaulItems"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/hauls/{haulId}/items/{itemId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                haulId: components["parameters"]["HaulId"];
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Take an item out of a haul
         * @description The item keeps its last share as its cost, which the seller can then change; the items
         *     still in the haul get their new shares. The haul's count stays as it is.
         */
        delete: operations["removeHaulItem"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/usage": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the plan's quota use
         * @description The account's use of each plan quota in the current period (the UTC calendar month
         *     until billing periods exist): AI items analyzed and premium identifications ("Identify
         *     harder"). A quota without `limit` is unlimited. Units are counted when a call succeeds,
         *     so a request that is still running is not counted yet.
         */
        get: operations["getUsage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/voice-corrections": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Interpret a spoken correction the app could not parse
         * @description Maps the short text of a spoken correction on the review screen ("the pattern is
         *     houndstooth, it's from the nineties") to proposed detail changes, with the cheap text
         *     model. The app transcribes speech on the device and parses routine phrases itself, so
         *     it sends only the phrases its own parser could not map, and only their text, never
         *     audio. The answer is a proposal: nothing is changed on the item, and the app shows each
         *     change for the seller to accept or undo before it saves anything (`replaceItem`).
         *     Canonical details (category, department, size type, colors, pattern, materials,
         *     condition) hold canonical values only, and `cost` and `listPrice` carry an `amount`;
         *     every other change carries a `value`. A phrase the model could not map is left out, so
         *     `changes` may be empty. The call is metered and counted in the account's daily AI
         *     budget like every AI call, but uses no plan quota: `429 ai_budget_exceeded` when the
         *     budget is used up, `503 service_unavailable` while AI is switched off or the model
         *     could not answer (retryable), and `403 forbidden` when AI is turned off for the account.
         */
        post: operations["interpretVoiceCorrection"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/marketplace-prefill": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        /**
         * What each marketplace's sell form will get for the item
         * @description For Depop, Poshmark, and Mercari: the marketplace's own category, size, condition,
         *     brand, colours, and material as Listora will fill their real forms, worked out from the
         *     item analysis and each marketplace's own category tree and form data
         *     (docs/features/marketplace-prefill.md). An in-between item gets the marketplace's
         *     default (a unisex tee goes under Men on Depop), which the seller can change. When
         *     Listora's mapping can't tell, the cheap AI picks from a ranked short list; when it is
         *     not sure either, the field is a question (`needsAnswer`) with that short list, for the
         *     review to ask before the seller lists. The AI is asked at most once per question
         *     (metered, counted in the daily AI budget, no plan quota); when AI is off or over its
         *     budget, the questions are simply asked. The detail parameters (`PrefillDetails`) carry
         *     the review's unsaved edits.
         */
        get: operations["getItemMarketplacePrefill"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/marketplace-prefill/answers": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Answer one of the pre-fill's questions
         * @description Records the seller's tap (or clears it) for the item's details as `details` has them,
         *     and answers the pre-fill worked out again. An answer holds while the item's category,
         *     department, and size stay as they were; after a change, the question is asked again.
         *     A listing created later names the answer (`createListing`). `422` for a value the
         *     marketplace doesn't offer.
         */
        put: operations["answerItemMarketplacePrefill"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/pricing": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        /**
         * Get price suggestions for an item
         * @description Every number carries its source. Without real sold data the response has no
         *     `soldComparables`, says so in `noSoldDataMessage`, and its tiers are based on the
         *     labeled AI estimate and the cost floor. Computing suggestions never calls AI; the
         *     estimate comes from the item's analysis. No eBay content is used to compute any price.
         */
        get: operations["getItemPricing"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/listings": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        /**
         * List an item's marketplace listings
         * @description At most one listing per marketplace, so this list is not paginated.
         */
        get: operations["listItemListings"];
        put?: never;
        /**
         * Create a draft listing for a marketplace
         * @description Creates the marketplace-specific variant as a `draft`. Nothing is sent to the
         *     marketplace until `publishListing`. `409 already_exists` when the item already has a
         *     listing on that marketplace.
         */
        post: operations["createListing"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/listing-links": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Link a listing the user already has on a marketplace
         * @description Records a listing the user created on a marketplace themselves, from the URL they
         *     shared from Safari or the marketplace app. The server reads the marketplace and the
         *     listing id from the URL (see `ListingLinkCreate`) and never fetches it. The listing is
         *     `assisted` and `active`, and its `verification` is `user_confirmation`: it is the
         *     user's word, never shown as confirmed by the marketplace. A `draft` or `ready` item
         *     becomes `listed`.
         *
         *     `409 already_exists` when this listing is already linked to an item (the message
         *     names that item's SKU) or the item already has a live listing on that marketplace.
         *     `409 invalid_state_transition` when the item is sold, shipped, archived, or being
         *     delisted after a sale. `422 validation_failed` (field `url`) when the URL is not a
         *     listing on a supported marketplace.
         */
        post: operations["linkItemListing"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/marketplace-categories/{marketplace}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        /**
         * The categories an item can be listed in on an automated marketplace
         * @description For Poshmark, Mercari, and Depop: the category Listora maps the item to (`suggested`),
         *     or none when the seller has to pick (a unisex or kids' item, or one Listora can't place),
         *     the likely ones first, and every category in that marketplace's own names. A listing
         *     names the seller's pick in `variant.categoryRef`, as `ref` gives it.
         *     `404` for another marketplace.
         */
        get: operations["getItemMarketplaceCategories"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listing-imports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create an item for a shared listing and link the listing to it
         * @description For a listing the user shared that has no item in Listora yet. Creates an import
         *     placeholder item, with the account's next SKU and the given title as its only detail
         *     (the user adds the rest later), and links the listing to it exactly as
         *     `linkItemListing` does, in one transaction. The item is `listed`.
         *
         *     `409 already_exists` when this listing is already linked to an item (the message
         *     names that item's SKU). `422 validation_failed` (field `url`) when the URL is not a
         *     listing on a supported marketplace.
         */
        post: operations["importSharedListing"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List listings across items
         * @description For views such as "everything that failed" or "everything on Depop". Newest first.
         */
        get: operations["listListings"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings/{listingId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        /** Get a listing and its current status */
        get: operations["getListing"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings/{listingId}/variant": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Replace a draft listing's variant
         * @description Only for `draft` listings; it changes nothing on the marketplace. A live listing is
         *     changed with `reviseListing` or `changeListingPrice` (`409 invalid_state_transition`
         *     otherwise). A draft whose listing failed stays changeable while every try is known to
         *     have left nothing on the shop (`FailedPost.canChange`), and the next try sends the
         *     change; one that may have reached the shop is refused like a live listing.
         */
        put: operations["replaceListingDraft"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings/{listingId}/publish": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Publish a draft listing to its marketplace
         * @description Queues a `create` operation. On an API marketplace the listing becomes `active` only
         *     after the marketplace confirms it on read-back. On an assisted marketplace it opens a
         *     `list_manually` task and the operation waits in `needs_user_action`.
         */
        post: operations["publishListing"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings/{listingId}/revise": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Change a live listing's details
         * @description Queues a `revise` operation with the new variant (title, description, aspects, price).
         *     Assisted marketplaces get an `edit_manually` task.
         */
        post: operations["reviseListing"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings/{listingId}/price": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Change a live listing's price
         * @description Queues a `price` operation. The listed price changes only once it is confirmed.
         *     Assisted marketplaces get an `edit_manually` task.
         */
        post: operations["changeListingPrice"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings/{listingId}/end": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * End (delist) a live listing
         * @description Queues an `end` operation. Assisted marketplaces get a `delist_manually` task.
         */
        post: operations["endListing"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings/{listingId}/relist": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Relist an ended listing
         * @description Queues a `relist` operation. Some marketplaces relist as a new listing with new
         *     external ids (Depop gets a new external SKU); `externalListingId` changes when
         *     confirmed.
         */
        post: operations["relistListing"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings/{listingId}/verify": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Check the listing's real state on the marketplace again
         * @description Queues a `verify` operation (a read-back only; nothing is changed on the marketplace).
         *     Only for API listings; assisted listings answer `409 marketplace_action_unavailable`.
         */
        post: operations["verifyListing"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listings/{listingId}/different-item": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Undo the seller's "same item" answer about a listing
         * @description The seller said a listing is this item, and it is not: the answer is undone. The item is
         *     what it was before it, and the listing is on an item of its own, with its sale when it made
         *     one. Only Listora's records change; nothing changes on the marketplace. Only for a listing
         *     one of the item's `sameItemAnswers` names; any other answers `404`. `409` in plain words,
         *     with nothing changed, while a change to the listing is under way, and once its sale is on a
         *     statement the seller paid (docs/features/shop-removal.md, "Undoing an answer").
         */
        post: operations["undoSameItemAnswer"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/failed-posts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The listings that did not go through, each with its form as the shop got it
         * @description Each listing whose newest change is a listing or a put back for sale that failed, on an
         *     item that can still be listed, newest first. Each one carries the sentence the seller
         *     already reads, how trying again sends it (`tryAgain`), and the shop's own form: every
         *     field Listora fills there, in the form's order with the refused ones first, its value as
         *     the next try sends it, and whether the shop kept it, refused it, or it is not known
         *     (docs/features/failed-posts.md). Reading changes nothing. Filters combine with AND.
         */
        get: operations["listFailedPosts"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List marketplace operations
         * @description Newest first. Filters combine with AND.
         */
        get: operations["listOperations"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations/{operationId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        /** Get an operation */
        get: operations["getOperation"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations/{operationId}/events": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        /**
         * List an operation's history
         * @description Oldest first (by `sequence`). Events are append-only.
         */
        get: operations["listOperationEvents"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations/{operationId}/retry": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Retry a failed operation
         * @description Only for `failed` operations. Queues the same operation again with a fresh set of
         *     attempts; its history keeps the failure. Its first step reads the listing back before
         *     sending anything, because an earlier attempt may have been applied.
         *     A failed listing or put back for sale whose every try is known to have left nothing on
         *     the shop is sent as the item and the listing are now, so a correction the seller saved
         *     after the failure is what the shop gets; `422 validation_failed` when the shop's rules
         *     refuse it as it is now. Any other retry sends what the operation was queued with.
         *     `409 invalid_state_transition` when the operation has not failed, or when a newer
         *     operation on the listing exists (retrying would undo it).
         */
        post: operations["retryOperation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations/{operationId}/try-now": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Run a waiting operation's next attempt now
         * @description Only while `retrying` (waiting for its next attempt after a transient failure) or
         *     `verifying` (waiting between read-backs). Moves the next attempt to now: the operation
         *     keeps its status, attempts, and error, and the attempt runs exactly as it would have later
         *     (a retry reads the listing back before sending anything). A step that runs on the seller's
         *     iPhone is taken on the phone's next look. `409 invalid_state_transition` for any other
         *     status.
         */
        post: operations["tryOperationNow"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations/{operationId}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Cancel an operation that has not been sent
         * @description Only while `queued` or `retrying`. Once a request may have reached the marketplace
         *     the operation cannot be canceled (`409 invalid_state_transition`), because its outcome
         *     must still be verified.
         */
        post: operations["cancelOperation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/connections": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List marketplace connections
         * @description One entry per supported marketplace, including assisted ones, so not paginated.
         */
        get: operations["listConnections"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/connections/{marketplace}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        /** Get one marketplace connection */
        get: operations["getConnection"];
        put?: never;
        post?: never;
        /**
         * Disconnect a marketplace account
         * @description Unlinks the marketplace and removes all of its data from the account: the stored tokens
         *     or session, its listings (and their links on items), the items only its import brought in
         *     that are not listed or sold anywhere else, its sales with their fees and Pack check
         *     orders, its offers, sale checks, imports, tasks, events, and the item history that names
         *     it; then it asks the marketplace to revoke Listora's access. Items made in Listora, and
         *     items listed on another marketplace, stay without that marketplace's listing. Nothing
         *     changes on the marketplace itself: its listings stay up there, and linking it again
         *     imports them and the sales history afresh. `404` when no account of the marketplace is
         *     linked; `409 connection_read_only` while the account is read only (the owner turns Read
         *     only off first, so an unlink and a relink never make it writable).
         */
        delete: operations["disconnectConnection"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/connections/{marketplace}/authorizations": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start connecting a marketplace account (OAuth)
         * @description Returns the marketplace's official authorization URL. The app opens it in
         *     `ASWebAuthenticationSession` with `callbackUrlScheme`. The marketplace redirects the
         *     browser to `handleConnectionCallback`, which exchanges the code on the server and
         *     redirects to the app. The app then reads the result with
         *     `getConnectionAuthorization`; it never trusts the redirect alone. Listora never asks
         *     for marketplace passwords. `409 marketplace_action_unavailable` for marketplaces
         *     without an authorized API connection.
         */
        post: operations["startConnectionAuthorization"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/connections/{marketplace}/authorizations/{authorizationId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
                authorizationId: components["parameters"]["AuthorizationId"];
            };
            cookie?: never;
        };
        /** Get the result of a connection attempt */
        get: operations["getConnectionAuthorization"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/connections/{marketplace}/callback": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        /**
         * OAuth redirect target (called by the marketplace, not the app)
         * @description The marketplace redirects the user's browser here after consent. No bearer token: the
         *     single-use, short-lived `state` binds the request to the authorization attempt. The
         *     server exchanges the code and always answers with a redirect to the app
         *     (`listora://connections/{marketplace}?authorizationId=...`), also on failure; the
         *     app then calls `getConnectionAuthorization`. Query parameter names follow OAuth 2.0.
         *     A request whose `state` names no attempt (missing, unknown, or already used by another
         *     marketplace) changes nothing and redirects without `authorizationId`; the app then
         *     reads the attempt it started. A repeated callback with the same `state` only redirects
         *     again.
         */
        get: operations["handleConnectionCallback"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/connections/{marketplace}/checks": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Check a marketplace connection now (Retry check)
         * @description Queues the same cheap read the daily health check makes, for this connection only. For
         *     an automation connection it asks for a check of the sign-in already linked again, where
         *     the connection runs (the browser runner or the seller's iPhone), as after linking (`getMarketplaceSession`), without the seller signing in again;
         *     a check still running is left to finish. The answer is the connection with a `Checking`
         *     status; read it again (or `getConnectionHealth`, or `getMarketplaceSession`) to see what
         *     the check found. Offered as the `check` action on a connection with a problem.
         *     `409 invalid_state_transition` for a connection a check cannot change (not connected,
         *     or waiting for the seller to reconnect or link again); `409
         *     marketplace_action_unavailable` when this server cannot check the marketplace.
         */
        post: operations["requestConnectionCheck"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/connections/{marketplace}/execution": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Choose where a connection's automated steps run
         * @description Moves the connection's automated steps to Listora's cloud browser runner or to the
         *     iPhone that linked it (docs/features/phone-execution.md). Work waiting for the phone
         *     moves to the cloud with it; a run the phone is in the middle of finishes there.
         *     `409 invalid_state_transition` for a marketplace that is not linked by signing in;
         *     `409 marketplace_action_unavailable` for a move to the cloud of a marketplace that
         *     refuses Listora's cloud servers (`execution.cloudAllowed` false).
         */
        put: operations["setConnectionExecution"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/connections/{marketplace}/read-only": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Make a connection read only, or let Listora change it again
         * @description With `readOnly` true, Listora only reads the account (imports, listings, sold items,
         *     sales, offers, sale checks) and never changes anything on it (docs/features/read-only.md):
         *     every change to its listings is refused with `409 connection_read_only`, the changes
         *     still waiting to be sent fail with that error at once, and the delists after a sale skip
         *     it. `403 forbidden` for anyone but the account's owner; `404` when the marketplace has
         *     no connection.
         */
        put: operations["setConnectionReadOnly"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/connection-health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * The account's connection health summary
         * @description Every marketplace's connection (as `listConnections`), what needs the seller's
         *     attention (broken or failing connections and grants that end within 30 days), the
         *     banner the app shows while anything does, and sale email forwarding.
         */
        get: operations["getConnectionHealth"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/marketplace-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the marketplaces linked by signing in
         * @description One entry per marketplace whose connection can be a browser session (`connect:
         *     session`): Poshmark, Mercari, Depop, eBay, and Vinted (Depop and eBay until their APIs
         *     are connected; an API connection is `api_connected`). Each says whether it is linked,
         *     where the app opens the marketplace's sign-in page, and which cookies to hand over. A
         *     marketplace whose linking has not passed live (Vinted, until its live link) is listed only
         *     in the owner's Test mode or once the account linked it; otherwise it is left out, and
         *     reading or linking it is `404`. Not paginated.
         */
        get: operations["listMarketplaceSessions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/marketplace-sessions/{marketplace}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        /**
         * Get one marketplace's sign-in link
         * @description The app polls this after `linkMarketplaceSession` until `status` is no longer
         *     `checking`. `404` for a marketplace that is not linked by signing in.
         */
        get: operations["getMarketplaceSession"];
        put?: never;
        /**
         * Link a marketplace with the session the user signed into in the app
         * @description The user signed into the marketplace's own sign-in page (`login.url`) inside the app,
         *     in a web view with its own data store, including any two-step check. The app sends
         *     that site's cookies (only those on `login.cookieDomains`), never the password, which
         *     Listora never sees. The server stores them encrypted with the token key (KMS envelope
         *     encryption) on the account's automation connection for the marketplace, and asks for one
         *     read-only check that the marketplace accepts them, where the connection runs: the
         *     browser runner, or the iPhone that linked it (`installationId`). The reply is
         *     `checking`; poll `getMarketplaceSession` for `linked` or `check_failed`. Relinking
         *     takes the same way and replaces the earlier session. Cookie values are never logged
         *     or returned.
         *
         *     `404` for a marketplace that is not linked by signing in. `409
         *     marketplace_action_unavailable` when the marketplace is connected through its API.
         *     `422 validation_failed` (field `cookies`) when a cookie is on another site's domain,
         *     every cookie has expired, or there are none.
         *
         *     A sign-in from the web app is answered `403 forbidden`: only the app on a device may.
         */
        post: operations["linkMarketplaceSession"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List sales
         * @description The sales feed, newest sold first or in the `sort` order, each with its delist runs. The
         *     sort applies to the sales the filters leave. A cursor continues only the sort it was
         *     issued for; with another `sort` it is `400`.
         */
        get: operations["listSales"];
        put?: never;
        /**
         * Record a sale manually ("Mark sold")
         * @description For sales Listora did not detect itself. One sale is one order; a bundle lists several
         *     items. Starts the same automatic delist run as a detected sale: every other listing
         *     of every item in the order gets a delist operation or an urgent assisted task. A
         *     sale that contains an already-sold item is recorded with `isDoubleSale: true` and a
         *     double-sale incident for that item instead of a second delist run.
         *     `422 validation_failed` when an item appears twice or a `listingId` does not belong
         *     to its item on `marketplace`.
         */
        post: operations["createSale"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/summary": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the seller's sales, in total and per marketplace
         * @description Every sale that stands (detected, confirmed, or shipped), all time, in total and on each
         *     marketplace: the sales the seller's connected marketplaces showed (their sales history
         *     included) and the ones entered by hand. A canceled or returned sale counts nowhere.
         */
        get: operations["getSalesSummary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/{saleId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        /** Get a sale and its delist run */
        get: operations["getSale"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /**
         * Correct a recorded sale's figures
         * @description The seller corrects what Listora recorded for a sale: what an item sold for, the day,
         *     where it sold, the shipping the buyer paid, the fees, the label cost. Only the figures
         *     sent change, and one sent as it already is changes nothing. Only Listora's record
         *     changes: nothing is sent to a marketplace and no listing is touched. Each change is kept
         *     in the sale's activity (what it was, what it is now), and the sale's `correctedFigures`
         *     name it, so a later read of the marketplace leaves it as the seller set it.
         *
         *     `409 invalid_state_transition` for a canceled or returned sale, and for `marketplace` on
         *     a sale Listora read from a marketplace. When the sale is on a client's statement that was
         *     marked paid and the client's share would differ, the request changes nothing and is
         *     answered `409 confirmation_required` with a sentence saying by how much; sent again with
         *     the header `Listora-Confirm: remove` (the word the seller typed), it saves. The paid
         *     statement itself stays as it was paid.
         */
        patch: operations["correctSale"];
        trace?: never;
    };
    "/v1/sales/{saleId}/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Confirm a sale
         * @description The seller confirms a `detected` sale. `409 invalid_state_transition` for any other
         *     status; `availableActions` lists what a sale allows.
         */
        post: operations["confirmSale"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/{saleId}/ship": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Mark a sale shipped
         * @description A `detected` or `confirmed` sale is `shipped`, and its items too. `shippingCost`
         *     records what the label cost outside the payout, for the profit; send `{}` without one.
         */
        post: operations["markSaleShipped"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/{saleId}/pack": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Mark an order packed
         * @description One tap on Pack: the order is packed, with nothing scanned, and moves on to be shipped
         *     (`fulfillment.stage` `to_ship`). An order already packed stays as it was packed. Only
         *     Listora's own record changes: the marketplace is told nothing.
         */
        post: operations["markSalePacked"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/{saleId}/unpack": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Undo that an order is packed
         * @description The order is to pack again, exactly as before it was packed. `409` once it shipped, and
         *     for a package with a photo, which this would delete (`fulfillment.canUndoPack`). Only
         *     Listora's own record changes.
         */
        post: operations["undoSalePacked"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/{saleId}/unship": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Undo that an order shipped
         * @description The sale and its items go back to what they were before the seller marked it shipped,
         *     packed or not. `409` for a sale that is not shipped, and for one its marketplace's own
         *     order page said shipped (`fulfillment.canUndoShip`). Only Listora's own record changes.
         */
        post: operations["undoSaleShipped"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/{saleId}/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Record that a sale was canceled
         * @description For a `detected` or `confirmed` sale whose order was canceled. Delists of the sale that
         *     reached no marketplace yet are stopped; the rest finish and show what is true. Each
         *     item with no other sale that stands goes back to inventory, and Listora asks whether
         *     to relist it (`items[].relist`, decided with `decideSaleRelist`). Nothing is relisted
         *     until the seller chooses.
         */
        post: operations["cancelSale"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/{saleId}/return": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Record that a sale was returned
         * @description For a `confirmed` or `shipped` sale the buyer returned. As with `cancelSale`, the
         *     items go back to inventory and Listora asks whether to relist them.
         */
        post: operations["recordSaleReturn"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/{saleId}/relist": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Answer "Relist it?" after a cancel or return
         * @description For each item whose `relist.decision` is `pending`: relist it on the chosen listings
         *     (each one a `relist` operation on the engine, shown on the item's listings until the
         *     marketplace confirms it or the user does an assisted step), or, with no listings, don't
         *     relist it. `409 invalid_state_transition` when an item's decision is not pending;
         *     `422 validation_failed` when a listing is not one of the item's options that can be
         *     relisted now.
         */
        post: operations["decideSaleRelist"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/profit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the profit dashboard for a period
         * @description The seller's results for the days `from` to `to` (inclusive) in `timeZone`: revenue,
         *     fees, shipping, cost of goods, net profit, ROI, the averages, sell-through, a series by
         *     day, week, or month, the seller's own totals per marketplace (in a fixed order, never
         *     ranked), the best and worst brands and categories, and dead stock today. Every amount is
         *     computed from the sales' fee lines and the items' costs exactly as each sale's own money
         *     is (`Sale`), so the dashboard and the sale screens agree to the cent. For an account with
         *     clients the report also says what the seller keeps once the clients' shares are off
         *     (`ProfitSummary.keep`, and per bucket and marketplace). No AI is involved.
         *     `422 validation_failed` when `to` is before `from`, the period is longer than 3660 days,
         *     or `timeZone` is not an IANA time zone.
         */
        get: operations["getProfit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/reports/year": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get a year's report
         * @description The seller's year in `timeZone`, for taxes and bookkeeping: the year's totals, each of its
         *     twelve months, and the seller's own totals per marketplace (in a fixed order, never
         *     ranked). Only sales that stand count (a canceled or returned sale counts nowhere), and
         *     every amount is split exactly as each sale's own money is (`Sale`), with a haul item's
         *     cost its share of the haul. A number Listora cannot compute reliably is absent rather than
         *     guessed: fees while a sale's fees are not yet the marketplace's own, cost of goods while an
         *     item has no cost, and profit while either is missing. For an account with clients each
         *     total also says what the seller keeps once the clients' shares are off
         *     (`ReportTotals.keep`). No AI is involved.
         *     `422 validation_failed` for a year outside 2000 to 2100 or an unknown `timeZone`.
         */
        get: operations["getYearReport"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/reports/sales-export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Export a year's sales as CSV
         * @description One CSV row per item sold in the year on a sale that stands, oldest first: the day it sold
         *     in `timeZone`, the marketplace and order number, the item, its price and its share of the
         *     order's shipping, fees, and label cost, its cost (and whether that is a haul share), and
         *     its profit. The fees and profit cells are empty while the sale's fees are not the
         *     marketplace's own, and the cost and profit cells while the item has no cost. For an
         *     account with clients the profit column is "Profit before the split", followed by
         *     "Client share", "You keep", and "Note"; a return after payout and a sale paid out and
         *     returned since are rows of their own, so the columns add up to the year report's. The app
         *     saves `content` as `fileName` and shares it. `422 validation_failed` as for
         *     `getYearReport`.
         */
        get: operations["exportSales"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/reports/inventory-export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Export the inventory as CSV
         * @description One CSV row per item the seller has now, by SKU: its details, status, the day it was added
         *     in `timeZone`, its purchase date and place, its cost (and whether that is a haul share),
         *     and its list price. An item given back to its client reads "Returned" in place of its
         *     status, with the day in "Returned on". The app saves `content` as `fileName` and shares it.
         *     `422 validation_failed` for an unknown `timeZone`.
         */
        get: operations["exportInventory"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/reports/expenses-export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Export a year's expenses as CSV
         * @description One CSV row per expense of the year, oldest first: the day, the category, the
         *     description, the miles and their deduction at the year's rate (empty while the year has
         *     no rate), the money spent, and the sourcing run's place when it was entered at checkout.
         *     The app saves `content` as `fileName` and shares it. `422 validation_failed` for a year
         *     outside 2000 to 2100.
         */
        get: operations["exportExpenses"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/expenses": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List a year's expenses
         * @description The year's expenses (miles and money spent), oldest day first, then in the order entered.
         *     `422 validation_failed` for a year outside 2000 to 2100.
         */
        get: operations["listExpenses"];
        put?: never;
        /**
         * Record an expense
         * @description Miles driven or money spent. Both `amount` and `miles`, neither, an amount of 0 or not in
         *     dollars, or a day outside 2000 to 2100 is `422`.
         */
        post: operations["createExpense"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/expenses/{expenseId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                expenseId: components["parameters"]["ExpenseId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Change an expense
         * @description Replaces the expense's day, category, description, and amount or miles; `422` as for `createExpense`.
         */
        put: operations["replaceExpense"];
        post?: never;
        /** Delete an expense */
        delete: operations["deleteExpense"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/expenses/mileage-rate": {
        parameters: {
            query: {
                /** @description The calendar year. */
                year: components["parameters"]["ReportYear"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get a year's standard mileage rate */
        get: operations["getMileageRate"];
        /**
         * Set a year's standard mileage rate
         * @description The seller's rate for the year, used for every mile of the year in Reports.
         */
        put: operations["setMileageRate"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/tasks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List assisted-mode tasks
         * @description Urgent first, then oldest first.
         */
        get: operations["listTasks"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/tasks/{taskId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: components["parameters"]["TaskId"];
            };
            cookie?: never;
        };
        /** Get a task */
        get: operations["getTask"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/tasks/{taskId}/complete": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: components["parameters"]["TaskId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Confirm that the user did the task
         * @description The explicit user confirmation that finishes an assisted operation. The linked
         *     listing then shows "Done (you confirmed)", never "confirmed by <marketplace>".
         *     `409 invalid_state_transition` when the task is not `open`.
         */
        post: operations["completeTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/tasks/{taskId}/dismiss": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: components["parameters"]["TaskId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Dismiss a task without doing it
         * @description Dismissing never counts as doing the work: a linked operation becomes `failed` (with
         *     a Retry action), not `succeeded`.
         */
        post: operations["dismissTask"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/invites": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the account's invites and the people who joined through them
         * @description Every invite the account made, newest first (at most 100), with each one's state and the
         *     invitee's email once they redeemed it. `canInvite` says whether this account may invite:
         *     only an account created directly may (an invited person's account may not), and for one
         *     that may not, `data` is empty.
         */
        get: operations["listInvites"];
        put?: never;
        /**
         * Create an invite
         * @description A new invite with a one-time code. The answer is the only time the code is shown: the
         *     server keeps only its hash. `403 forbidden` when this account may not invite
         *     (`canInvite`), and `409 invalid_state_transition` when it already has 20 invites nobody has
         *     used yet.
         */
        post: operations["createInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/invites/{inviteId}/revoke": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                inviteId: components["parameters"]["InviteId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Revoke an invite, or the access of the person who joined through it
         * @description An invite nobody redeemed can no longer be. Once someone redeemed it, they can no longer
         *     sign in: their sessions end and the API refuses them at once. Their account and its data
         *     are kept, so `restoreInvite` gives the access back. Revoking a revoked invite changes
         *     nothing. A `503` (the sign-in provider did not answer) revoked nothing; retry it.
         */
        post: operations["revokeInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/invites/{inviteId}/restore": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                inviteId: components["parameters"]["InviteId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Give a revoked person their access back
         * @description Only for a revoked invite that someone had redeemed (`restore` is in `availableActions`):
         *     they can sign in again, to their own account as they left it. `409
         *     invalid_state_transition` otherwise; an invite revoked before anyone redeemed it is
         *     replaced by a new one instead.
         */
        post: operations["restoreInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/invite-redemptions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Redeem an invite code with the invitee's email (no sign-in yet)
         * @description The first step of signing up: the invitee, not signed in yet, enters the code they were
         *     sent and their own email. No bearer token: the code is the credential. It binds the invite
         *     to the email and lets that email sign in; the app then signs in with the emailed one-time
         *     code as usual, and the first signed-in request creates the invitee's own, empty account.
         *
         *     Redeeming is safe to repeat: the same code and email give the same answer (so the
         *     `Idempotency-Key` is not stored), and until the invitee has signed in, the same code with
         *     another email moves the invite to that address (a typo), a few times at most. While
         *     `status` is `email_verification_sent`, the sign-in codes cannot reach the address yet: the
         *     invitee opens the verification link emailed to them, then redeems again.
         *
         *     `404 not_found` for a code that names no invite, `409 invalid_state_transition` for an
         *     invite that expired, was revoked, or was already used by someone who signed in, and `409
         *     already_exists` for an email that already has a Listora account. Wrong codes are limited
         *     (`429 rate_limited`).
         */
        post: operations["redeemInvite"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sale-emails": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the sale email forwarding address and its status
         * @description The account's forwarding address (created on first use), the setup steps, the provider's
         *     forwarding confirmation while it waits, and the "ask before auto-delist" setting.
         */
        get: operations["getSaleEmails"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sale-emails/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Replace the sale email setting
         * @description Turns "ask before auto-delist" on or off for sales found by email.
         */
        put: operations["replaceSaleEmailSettings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/today": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get what needs the seller today
         * @description The Today screen: one card per thing that needs the seller (items to ship, delists that
         *     are not done, connections to reconnect, a client's pickup to finish listing or to give
         *     back, and drafts to review), most urgent first, and the money summary. Computed from the
         *     account's own data on every request, with no AI and no marketplace call, so the app asks
         *     for it each time it opens. A card is gone once its work is done. A time zone the server
         *     does not know is `422 validation_failed`.
         */
        get: operations["getToday"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/today/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the morning summary setting
         * @description The account's morning summary notification setting (defaults until saved).
         */
        get: operations["getTodaySettings"];
        /**
         * Replace the morning summary setting
         * @description Turns the morning summary on or off and sets its time, in the device's time zone. A time
         *     zone the server does not know is `422 validation_failed`.
         */
        put: operations["replaceTodaySettings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/listing-refresh/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the listing refresh setting
         * @description How often the account's live listings are refreshed, and the quiet window.
         */
        get: operations["getListingRefreshSettings"];
        /**
         * Replace the listing refresh setting
         * @description Sets how often Listora refreshes live listings that have not sold, and the quiet window,
         *     in the device's time zone. It changes no listing by itself: the schedule refreshes each
         *     listing when it is next due.
         */
        put: operations["replaceListingRefreshSettings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        /**
         * Get an item's refresh cadence
         * @description The item's own refresh cadence, if it has one, and the account's.
         */
        get: operations["getItemRefresh"];
        /**
         * Replace an item's refresh cadence
         * @description Gives the item its own refresh cadence over the account's (for example `off` for one item),
         *     or, without `cadence`, makes it follow the account's again.
         */
        put: operations["replaceItemRefresh"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/price-drops": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List price drop rules and planned drops
         * @description The account's price drop rules and each planned drop, so the seller sees every drop before
         *     it runs (docs/features/price-drops.md). `404` while price drops are not shown to the
         *     account (they have not passed live, and it is not in Test mode).
         */
        get: operations["listPriceDrops"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/price-drops/defaults": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get a new price drop rule's defaults
         * @description What a new rule starts from, from the seller's own days to sell: for the item's brand with
         *     `itemId` (and its own lowest price as the floor), for `brand`, or over all their sales.
         */
        get: operations["getPriceDropDefaults"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/price-drops/rules": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create a price drop rule
         * @description A rule for one item or a brand, on. It changes no price by itself: its first drops come at
         *     the earliest a day later, after the seller has seen them planned.
         */
        post: operations["createPriceDropRule"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/price-drops/rules/{ruleId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                ruleId: components["parameters"]["PriceDropRuleId"];
            };
            cookie?: never;
        };
        get?: never;
        /** Change a price drop rule, or turn it on or off */
        put: operations["replacePriceDropRule"];
        post?: never;
        /**
         * Delete a price drop rule
         * @description A drop already queued still runs; the rest are no longer planned.
         */
        delete: operations["deletePriceDropRule"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the Pack check setting
         * @description Whether Pack check is on (off until the seller turns it on).
         */
        get: operations["getPackCheckSettings"];
        /**
         * Turn Pack check on or off
         * @description Turning it on asks for a read of the labels of the orders that still need a package
         *     (`refreshPackLabels`).
         */
        put: operations["replacePackCheckSettings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/stickers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the sticker size
         * @description The label size item stickers are printed and saved in, one per account, which the app and
         *     the website both follow. It has nothing to do with whether Pack check is on.
         */
        get: operations["getStickerSettings"];
        /**
         * Choose the sticker size
         * @description Stickers are made in this size from then on. No item changes.
         */
        put: operations["replaceStickerSettings"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/orders": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the orders to pack
         * @description The to-ship list: one order per sale that still stands and is not shipped, newest first,
         *     with its items, the buyer's first name, its label, and whether it is packed (a packed order
         *     stays a day). Computed from the account's own data, with no marketplace call.
         */
        get: operations["listPackOrders"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/refresh": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Read the orders' shipping labels
         * @description Asks for a read of the shipping labels of the orders that need one, from each
         *     marketplace's own order pages through the seller's session (only reads; nothing changes on
         *     a marketplace). The reads run on the seller's iPhone; the app runs them and lists the
         *     orders again. An order is not read again sooner than the read rules allow, however often
         *     this is called.
         */
        post: operations["refreshPackLabels"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/scan": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Check a scanned label
         * @description What a scanned shipping label (and optionally the item's sticker) means for the package
         *     being packed (`saleId`), or, without one, which order the label is for. Only reads:
         *     `packOrder` packs. At least one of `label` and `sticker` is needed (`422` otherwise);
         *     an order that isn't the account's is `404`. With `usePulls`, the label of an order whose
         *     items were all pulled (`pullItem`) is a match by the pull, with no sticker scanned.
         */
        get: operations["checkPackScan"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/orders/{saleId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        /**
         * Get one sale's package
         * @description One sale's order as Pack check sees it, for the sale's own screen: its items, label, and
         *     whether it is packed (when, and how it matched). Any of the account's sales, packed or
         *     not, also once it is off the to-ship list; whether it still needs shipping is the sale's
         *     own status. A sale that isn't the account's, or whose package is past buyer data
         *     retention, is `404`. Only reads; no marketplace call.
         */
        get: operations["getPackOrder"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/orders/{saleId}/pack": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Pack an order
         * @description Records that the scanned label went on this order's package. The scan is checked again:
         *     a label that is another order's, already on a package, or with another item's sticker is
         *     `409 pack_refused` (its `message` says why), and so is a label Listora doesn't know
         *     unless `photoCheck` says the seller checked it against the item's photo. An order that is
         *     packed already, shipped, canceled, or returned is `409 invalid_state_transition`.
         */
        post: operations["packOrder"];
        /**
         * Unpack an order
         * @description Takes the order off its package, to pack it again; its package photo goes too. An order
         *     that isn't packed is `404`.
         */
        delete: operations["unpackOrder"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/orders/{saleId}/label-print": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Record a print of the order's label
         * @description Records that the app printed this order's shipping label (with its item stickers), so the
         *     next print of the same label warns first (`PackLabel.printed`). The label must still be
         *     the order's: one that changed since the app loaded it, or an order with no label Listora
         *     knows, is `409 invalid_state_transition`, and so is an order that no longer needs a
         *     package. Listora never sees the label's file, which the app downloads from the
         *     marketplace itself.
         */
        post: operations["recordLabelPrint"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/orders/{saleId}/photo": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Add the package photo
         * @description Keeps one photo of the open package with its label, for a claim. It is stored without its
         *     metadata (no location). The order must be packed and have no photo yet
         *     (`409 invalid_state_transition` otherwise: remove the photo first to take another); a file
         *     that isn't a readable JPEG is `422`. The upload follows the upload session rules
         *     (`409 upload_incomplete`, `upload_expired`, `already_exists` for a file already used).
         */
        post: operations["addPackPhoto"];
        /**
         * Remove the package photo
         * @description Deletes the package photo, to take another. An order without one is `404`.
         */
        delete: operations["removePackPhoto"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/pulls": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the sold items to pull from the shelves
         * @description The To pull list: the items of the orders to pack that are still on the shelf, grouped by
         *     storage bin in walking order (the bins by their code as people read it, the items in no
         *     bin last), with how many are left and how many are pulled, so the seller gathers what
         *     sold in one trip. While Pack check is off the list is empty and `summary` says how to
         *     turn it on. Computed from the account's own data, with no marketplace call.
         */
        get: operations["listPullItems"];
        put?: never;
        /**
         * Pull a sold item from the shelf
         * @description A scan at the shelf: `code` is what the camera read from an item's sticker, or the item's
         *     code as the seller typed it (`JR14`, `jr 14`, and `JR-014` are all `JR014`). When the item
         *     sold and its order still waits to ship, records that the item is off the shelf for that
         *     order (`pulled`); an order whose items are all pulled is ready to pack, and a client that
         *     says so packs it with its label alone (`PackOrderPack.usePulls`). Every other answer
         *     changes nothing and says why in the server's words: not sold, already pulled, already
         *     packed or shipped, canceled or refunded, a bin's sticker, a code no item has, or Pack
         *     check off. A pull records only that: it never changes the item, its code, its bin, its
         *     listing, its price, the sale, or anything on a marketplace. Always `200`.
         */
        post: operations["pullItem"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/pulls/check": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Check whether an item is one to pull
         * @description What `pullItem` would answer for `code`, without recording anything: `to_pull` (with
         *     `canPull`) where it would pull the item. For a screen that shows one item and offers to
         *     mark it ready to pack. Only reads.
         */
        get: operations["checkPull"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pack-check/orders/{saleId}/pulls/{itemId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Put a pulled item back
         * @description "Put it back": ends the item's pull for the order, so the item is to pull again and the
         *     order is no longer ready to pack. The record of the pull stays in the item's and the
         *     sale's activity. An item that isn't pulled for that order is `404`; an order that is
         *     packed already is `409 invalid_state_transition` (unpack it first).
         */
        delete: operations["putBackItem"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/devices/{installationId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description The app installation's id, which it keeps in its Keychain. */
                installationId: components["parameters"]["InstallationId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Register this device
         * @description The app registers its installation (an id it keeps in its Keychain) on every launch and
         *     whenever its APNs token changes: its name, the phone runtime version it speaks, and
         *     where push notifications reach it. The device that links a marketplace runs that
         *     marketplace's automated steps when they run on the phone.
         *
         *     A sign-in from the web app is answered `403 forbidden`: only the app on a device may.
         */
        put: operations["registerDevice"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/phone-runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Claim the next work waiting for this phone
         * @description Claims the next due work waiting for the device (delists after a sale first) and
         *     returns its first script call; no `run` when nothing waits. A marketplace with a run
         *     under way gets no second one, so a phone that runs marketplaces side by side claims
         *     once per free marketplace, naming the runs it still runs. The claim holds for a few
         *     minutes from each call and answer; a phone that stops answering lets it lapse, and the
         *     work is recovered on the server. `409 app_update_required` when the app's runtime
         *     speaks another version of calls than the server's.
         *
         *     A sign-in from the web app is answered `403 forbidden`: only the app on a device may.
         */
        post: operations["claimPhoneRun"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/phone-runs/wait": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Wait for this phone's next work
         * @description While the app is open and has claimed everything it can, it waits here instead of
         *     looking again on a timer: the answer comes as soon as work for this phone may be
         *     claimable (the engine handed a change to the phone, a check came due, a run's claim
         *     ended), with `ready`, or once `waitSeconds` passed with none. The app then claims as
         *     usual. It only reads: nothing is claimed or changed here, so a wait the app gives up on (a
         *     trigger in the app, the app leaving) leaves nothing behind.
         *
         *     A sign-in from the web app is answered `403 forbidden`: only the app on a device may.
         */
        get: operations["waitForPhoneWork"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/phone-runtime": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the phone runtime the server runs its phone work with
         * @description The phone runtime (`listoraPhone`, built from the server's own automation code), so the
         *     app runs exactly the marketplace scripts the server replays its answers through, and a
         *     fix to a marketplace's pages reaches the phone with the server, without an app update.
         *     With `have` naming the digest the app already runs, the answer leaves out `source`.
         *
         *     A sign-in from the web app is answered `403 forbidden`: only the app on a device may.
         */
        get: operations["getPhoneRuntime"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/phone-runs/{runId}/calls/{index}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                runId: components["parameters"]["RunId"];
                /** @description The call's place in its run, from 0 (path parameters are text). */
                index: components["parameters"]["CallIndex"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Answer a phone call of a run
         * @description The phone's answer for the run's call `index`, as its runtime returned it. The server
         *     records it, runs the work on with it, and returns the next call; no `run` once the work
         *     is done (its result recorded). Sending the same answer again changes nothing. `404`
         *     when the run is over or lapsed; `409 invalid_state_transition` for an answer to a call
         *     the run is not waiting for.
         *
         *     A sign-in from the web app is answered `403 forbidden`: only the app on a device may.
         */
        put: operations["answerPhoneCall"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/activity": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        /**
         * List an item's activity
         * @description Everything that happened to the item, newest first: its changes, every step of every
         *     marketplace action on its listings, each browser session that ran one (in Listora's cloud
         *     browser or on the seller's iPhone, with its steps and their times), the tasks it gave the
         *     seller, its sales, the checks that saw them, and the delists they started.
         */
        get: operations["listItemActivity"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/activity/removals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the listings Listora ended after a sale
         * @description The history of automatic removals: one entry per listing Listora ended, or tried to end,
         *     by itself because its item sold on another shop, newest first. Its title says what became
         *     of the listing and on which shop, its detail which item sold where and why this listing
         *     was the one to end (the code both listings carry, when that is what matched), and `at`
         *     when it last changed: for an ended listing, when the shop confirmed it.
         */
        get: operations["listRemovalActivity"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/operations/{operationId}/activity": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        /**
         * List a marketplace action's activity
         * @description One marketplace action, newest first: each of its steps, each browser session that ran
         *     one with its steps and their times, and the tasks it gave the seller.
         */
        get: operations["listOperationActivity"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sales/{saleId}/explanation": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        /**
         * Explain how a sale was found and what it started
         * @description How Listora learned of the sale (which sale check saw it, where, and when; or the
         *     marketplace's notification, a forwarded email, the seller's entry), when it was recorded,
         *     each delist it started on the other marketplaces and how it ended, and its timeline.
         */
        get: operations["getSaleExplanation"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/imports": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the marketplaces Listora imports listings from, each with its latest import
         * @description One entry per marketplace Listora imports from (those whose imports passed live,
         *     docs/features/verified-features.md): whether an import can start now (the marketplace is
         *     linked, none is under way) or why not, and its newest import with its progress and summary.
         */
        get: operations["listListingImports"];
        put?: never;
        /**
         * Import the seller's listings for sale on a marketplace
         * @description Starts reading the seller's listings for sale on a linked marketplace, a page at a time
         *     where the marketplace runs (the seller's iPhone, or Listora's cloud browser), read-only:
         *     nothing on the marketplace changes. Each listing becomes an item already listed there, is
         *     added to the item it is the same as, or becomes a question for the seller.
         *     `marketplace_not_connected` when the marketplace is not linked, `already_exists` while an
         *     import of it is under way, `marketplace_action_unavailable` for a marketplace Listora
         *     doesn't import from.
         */
        post: operations["startListingImport"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/imports/{importId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                importId: components["parameters"]["ImportId"];
            };
            cookie?: never;
        };
        /** Get an import's progress and summary */
        get: operations["getListingImport"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/imports/{importId}/questions": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                importId: components["parameters"]["ImportId"];
            };
            cookie?: never;
        };
        /**
         * List the import's questions for the seller
         * @description The listings the import was not sure about: each may be an item Listora already has, and
         *     the seller says which, or that it is an item of its own, or to leave it out. At most 200,
         *     oldest first.
         */
        get: operations["listListingImportQuestions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/imports/{importId}/questions/{questionId}/answer": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                importId: components["parameters"]["ImportId"];
                questionId: components["parameters"]["QuestionId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Answer one of the import's questions
         * @description `same_item`: the listing is that item (one of the question's candidates), and becomes its
         *     listing on the marketplace. `new_item`: it is an item of its own, imported with its photos.
         *     `skip`: it is not imported. `invalid_state_transition` for a question already answered,
         *     `marketplace_action_unavailable` when the item already has a listing there.
         */
        post: operations["answerListingImportQuestion"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/offer-checks": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * When each marketplace's offers were last read
         * @description One entry per linked marketplace whose offers Listora reads, on the seller's iPhone (those whose offer reads passed live, docs/features/verified-features.md).
         */
        get: operations["listOfferChecks"];
        put?: never;
        /**
         * Read the seller's offers now
         * @description Asks for a read of the offers on each linked marketplace (only reads; nothing changes on a
         *     marketplace). The reads run on the seller's iPhone, at most one per marketplace every 10
         *     minutes however often this is called. Each pending offer becomes an `answer_offer` task.
         */
        post: operations["requestOfferChecks"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/offers/{offerId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                offerId: components["parameters"]["OfferId"];
            };
            cookie?: never;
        };
        /** Get an offer and the newest answer to it */
        get: operations["getOffer"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/offers/{offerId}/quote": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                offerId: components["parameters"]["OfferId"];
            };
            cookie?: never;
        };
        /**
         * What a price on the offer gives the seller after fees
         * @description For the counteroffer's confirmation; an estimate from Listora's fee tables, with no marketplace call.
         */
        get: operations["getOfferQuote"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/offers/{offerId}/responses": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                offerId: components["parameters"]["OfferId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Accept, decline, or counter an offer
         * @description The seller's confirmed answer, sent once from their iPhone and shown as done only once a
         *     read of the offer on the marketplace shows it (`OfferResponse`). An accepted offer then
         *     goes through the normal sale flow when the marketplace shows it sold. `409` when the offer
         *     no longer waits on the seller or an answer is already under way
         *     (`invalid_state_transition`), or Listora can't answer offers on that connection
         *     (`marketplace_action_unavailable`); `422` when the amount moved or the counter is out of
         *     range.
         */
        post: operations["answerOffer"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sync": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Each linked marketplace's sync
         * @description What each marketplace linked by signing in is reading now, what its last sync found, and
         *     when a read last got through (docs/features/sync.md).
         */
        get: operations["getSyncStatus"];
        put?: never;
        /**
         * Sync every linked marketplace now
         * @description Asks for read-only checks of every marketplace linked by signing in: its sales, the
         *     buyers' offers, and its listings once the seller imported them. Only reads; nothing changes
         *     on a marketplace, and a read-only connection is read like any other. A marketplace synced
         *     in the last 2 minutes (6 hours for listings) is not read again. The reads of marketplaces
         *     that run on the seller's iPhone wait for it to claim them.
         */
        post: operations["requestSync"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/marketplace-features": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * What Listora shows the seller of each marketplace
         * @description Each marketplace's features that passed a live end-to-end test on a real account
         *     (docs/features/verified-features.md). The app shows a feature of a marketplace (its
         *     screens, rows, buttons, empty states, and errors) only when it is in that marketplace's
         *     `features`; anything else is hidden, and the server never queues its checks either. The
         *     same for every account, except the deployment owner's in Test mode
         *     (docs/features/test-mode.md): it gets every built feature, and `testing` names the ones
         *     on only for the test. `testMode` is present only for an account that may turn it on.
         */
        get: operations["listMarketplaceFeatures"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/marketplace-features/test-mode": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Turn Test mode on or off
         * @description Test mode (docs/features/test-mode.md) gives the deployment owner's account every
         *     marketplace feature that is built but has not passed live, to live-test it; each run of one
         *     is recorded in the owner's log. Only the owner or an admin of the owner's account may turn
         *     it on; for any other account Test mode does not exist (`404`). A read-only connection stays
         *     read-only in Test mode.
         */
        put: operations["setTestMode"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sourcing/kit": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the sourcing kit
         * @description The household's own sales, grouped for sourcing: by brand, then brand and category, then
         *     brand, category, and size. Each group has its sales per marketplace (count, the price
         *     range, the median payout after the marketplace's fees) and how many such items sit
         *     unsold. A few KB, read once while online so the app can look a brand up at the store with
         *     no signal. Only real sales count: sales that stand (not canceled or returned), from the
         *     last `windowDays`, on marketplaces whose sales history is on for the account (it passed
         *     live, or the account is in Test mode). Without such sales `buckets` is empty. `insights`
         *     is the same sales and the stock read as advice: the brand and item type pairs that sell
         *     best and worst, and what to look for. Computing it never calls a marketplace or AI.
         */
        get: operations["getSourcingKit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sourcing/cost": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get where I source
         * @description Where the household sources and what an item costs there, which the scan's call weighs the
         *     payouts against: at the bins (an outlet that sells by the pound) each item's typical weight
         *     for its category at `binsPricePerPound`, or at a thrift store its typical shelf price for
         *     its category, or `storeItemPrice` when the seller set one. An account that never saved its
         *     own gets Listora's default, the bins at $1.99 a pound, with `isDefault` true.
         */
        get: operations["getSourcingCost"];
        /**
         * Replace where I source
         * @description Saves where the household sources; the scans made from then on weigh it (scans already made
         *     keep their call). A price left out takes Listora's default: $1.99 a pound at the bins, and
         *     the typical price by category at a store. A price out of bounds ($0.10 to $20 a pound, $0 to
         *     $1,000 an item) or not in USD is `422 validation_failed`. It belongs to the account, so a
         *     member who is not its owner or an admin gets `403 forbidden`.
         */
        put: operations["replaceSourcingCost"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sourcing-runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start a sourcing run
         * @description Starts one trip to a store (docs/features/thrift-scan.md): every item the seller scans
         *     there (`createScan`) belongs to it, and the items they keep join it. Only for an account
         *     the thrift scan is on for (`listMarketplaceFeatures`'s `app`); otherwise `404`.
         */
        post: operations["createSourcingRun"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sourcing-runs/{runId}/end": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * End a sourcing run
         * @description Ends the run: its scans that were not kept count as skipped, and none of them can be kept
         *     any more. Ending a run that already ended answers it as it is.
         */
        post: operations["endSourcingRun"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sourcing-runs/{runId}/checkout": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Check out a sourcing run into a haul
         * @description At the register: the run's kept items become one haul (`createHaul`) of what the seller
         *     paid, each item costing its share, and the run ends (its scans not kept are skipped). A
         *     kept scan whose item the app had not sent yet is kept now. Answers the run's summary,
         *     with the estimated profit. A run already checked out or ended is `409`; a listed scan
         *     that is not a kept or open scan of this run is a `422` field error.
         */
        post: operations["checkoutSourcingRun"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/sourcing-runs/{runId}/summary": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        /**
         * Get a sourcing run's summary
         * @description The run's counts, its kept items' estimated resale, and once checked out its haul and
         *     estimated profit. Only for an account the thrift scan is on for; otherwise `404`.
         */
        get: operations["getSourcingRunSummary"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/scans": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Scan an item at the store
         * @description The thrift scan's read (docs/features/thrift-scan.md): one shot of the item and an
         *     optional tag close-up, sent inline as small JPEGs, with the text the phone read on the
         *     tag and the seller's spoken note. Answers at once with what the item is, the household's
         *     own sales like it, a labeled AI estimate, and the Buy / Your call / Skip call with its
         *     confidence and what it rests on. The call judges resale value only: no cost or profit,
         *     which come at the haul's checkout. The images are checked, sent to the AI, and dropped:
         *     only their hash is kept. Nothing is read from or sent to a marketplace.
         *
         *     The read is metered and counted in the account's daily AI budget, but uses no plan
         *     quota. Only for an account the thrift scan is on for (`404` otherwise, and for a run of
         *     another account); `409 invalid_state_transition` when the run ended;
         *     `429 rate_limited` past the account's daily scan limit and `429 ai_budget_exceeded`
         *     once the AI budget is used up; `503 service_unavailable` while AI is switched off or
         *     the model could not answer (retryable); `403 forbidden` when AI is turned off for the
         *     account. `replacesScanId` names an earlier scan of the same item (a note added after
         *     its read), which is then no longer offered to keep.
         */
        post: operations["createScan"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/scans/{scanId}/keep": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                scanId: components["parameters"]["ScanId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Keep a scanned item
         * @description The seller is buying the item: creates its `draft` item (with its SKU), its details
         *     the scan's read (provenance `ai`): the title, brand, category, department, size, and
         *     condition. Attach its photos as for any item. A scan already kept answers `200` with
         *     its item instead of creating another, so an app that keeps it again, even after the
         *     Idempotency-Key has expired, never creates two. `409 invalid_state_transition` when
         *     the scan's run ended without it, or a later scan replaced it.
         */
        post: operations["keepScan"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/scans/{scanId}/research": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                scanId: components["parameters"]["ScanId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Look the scanned item up on the web
         * @description After the scan's read, the app asks for this without waiting on it: what the web says
         *     about the identified brand and item, the way a seller would ask a chatbot that searches.
         *     The server searches (the Claude API's web search, at most two searches) for the original
         *     retail price on the brand's or a retailer's site or another reputable source, and how such
         *     items resell, keeps only the numbers whose page the search returned, and answers the scan
         *     again with its `research`, `retail`, and the call made again with it (web info ranks after
         *     the household's own sales and before the AI estimate, and never makes a high-confidence
         *     call). One brand makes many models in every category, so an item's results are reused only
         *     for the same exact model (its model or style number, item type, and era) for 30 days; an
         *     item whose exact model the read could not pin is looked up afresh every time, its retail
         *     price a range across the likely models it names. A brand's resale reputation is kept for 7
         *     days. A scan already researched answers as it is; a read without a brand answers
         *     `no_brand`.
         *     Metered in the daily AI budget like the read: `429 ai_budget_exceeded`,
         *     `503 service_unavailable` (retryable), `403 forbidden` as for `createScan`.
         */
        post: operations["researchScan"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/scans/{scanId}/comparisons/{comparisonId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                scanId: components["parameters"]["ScanId"];
                comparisonId: components["parameters"]["ComparisonId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Answer a marketplace comparison read
         * @description The phone's answer to a scan's comparison it was asked to read (a `checking` entry of
         *     `comparisons`, docs/features/thrift-scan.md, "Marketplace comparisons"): the counts and
         *     quartiles of the listings like the item in the marketplace's public search, read logged
         *     out, or why there are none. Answers the scan with the comparison in it and the call made
         *     again. A check (`check`) pauses the marketplace's comparisons for the account for 24 hours,
         *     and a request to slow down (`rate_limited`) for an hour; Listora never passes a check. An
         *     answer to a comparison already answered changes nothing and answers the scan as it is.
         *     `404` where the thrift scan or the marketplace's comparisons are not on for the account,
         *     or for another account's scan.
         */
        put: operations["saveScanComparison"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/storage-locations": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List bins
         * @description Every bin of the account, by code, and the code to offer for the next one.
         */
        get: operations["listStorageLocations"];
        put?: never;
        /**
         * Make a bin
         * @description A code another bin of the account has (whatever its case) is `409 already_exists`; a
         *     code with other characters than letters, digits, spaces, and `- . /` is `422`. An account
         *     has at most 1000 bins.
         */
        post: operations["createStorageLocation"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/storage-locations/{storageLocationId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                storageLocationId: components["parameters"]["StorageLocationId"];
            };
            cookie?: never;
        };
        /** Get a bin and what is in it */
        get: operations["getStorageLocation"];
        /**
         * Rename a bin
         * @description Its items stay in it. A code another bin has is `409 already_exists`. A sticker printed
         *     with the old code no longer scans as this bin.
         */
        put: operations["replaceStorageLocation"];
        post?: never;
        /**
         * Delete a bin
         * @description Its items stay in inventory, in no bin.
         */
        delete: operations["deleteStorageLocation"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/storage-locations/{storageLocationId}/items": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                storageLocationId: components["parameters"]["StorageLocationId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Put items in a bin
         * @description Each item leaves the bin it was in for this one (a bin sticker scanned on the item's
         *     screen, or a run's kept items put away together). Every item that moves gets a new
         *     `version` and an `item.updated` entry in its history.
         */
        post: operations["addStorageLocationItems"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/storage-locations/{storageLocationId}/items/{itemId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                storageLocationId: components["parameters"]["StorageLocationId"];
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Take an item out of a bin
         * @description The item is then in no bin. `404` when the item is not in this bin.
         */
        delete: operations["removeStorageLocationItem"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/clients": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List clients
         * @description Every client of the account, by number, with how many items are still to sort and how
         *     many are the seller's own (the sidebar's "To sort" and "My own").
         */
        get: operations["listClients"];
        put?: never;
        /**
         * Add a client
         * @description The client takes the account's next number, for good. Code letters another client of the
         *     account has are `409 already_exists`. An account has at most 200 clients.
         */
        post: operations["createClient"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/clients/{clientId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        /** Get a client */
        get: operations["getClient"];
        /**
         * Change a client's details
         * @description Full replacement: a contact or payout detail left out is cleared. Code letters another
         *     client has are `409 already_exists`. New letters apply to the codes given out from now on;
         *     the codes already on items stay.
         */
        put: operations["replaceClient"];
        post?: never;
        /**
         * Delete a client
         * @description Only a client with no items, such as one added by mistake: `409 invalid_state_transition`
         *     while any item is theirs, or while other records name them. Their pickups go with them.
         *     The number is not given out again.
         */
        delete: operations["deleteClient"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/client-code-letters": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Suggest code letters for a new client
         * @description The name's initials when no client has them, otherwise the initials with one more letter.
         *     It only reads; `createClient` has the last word on letters that are taken.
         */
        get: operations["suggestClientCodeLetters"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/clients/{clientId}/agreement": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        /**
         * Get a client's signed agreement
         * @description The pages of the signed agreement kept with the client, in order; no pages when none is
         *     kept. It names the pages only: each page's file is read with `getClientAgreementPage`.
         *     The agreement is private to the account: it is in no other answer (not in `Client`, not
         *     in a client update), is never sent to the AI or to a marketplace, and is never read for
         *     its text.
         */
        get: operations["getClientAgreement"];
        /**
         * Set a client's signed agreement
         * @description Makes the named pages the client's agreement, in the order named: pages added with
         *     `addClientAgreementPage`, pages the agreement already has, or both. Every other page of
         *     the client is deleted with its file, so naming only new pages replaces the agreement,
         *     and leaving a page out removes it. A page that is not this client's is `422`.
         */
        put: operations["replaceClientAgreement"];
        post?: never;
        /**
         * Remove a client's signed agreement
         * @description Deletes every page of the client, saved or not, with its file. `204` also when the
         *     client has no agreement.
         */
        delete: operations["deleteClientAgreement"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/clients/{clientId}/agreement/pages": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Upload a page of a client's signed agreement
         * @description Stores one page: a JPEG photo or a PDF file, at most 5 MiB, told apart by its own bytes
         *     (any other file is `422`). A photo is stored upright and without its metadata (no
         *     location). The page is not part of the agreement until `replaceClientAgreement` names
         *     it; one never named is deleted once it is an hour old, when a later page is uploaded.
         */
        post: operations["addClientAgreementPage"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/clients/{clientId}/agreement/pages/{agreementPageId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                agreementPageId: components["parameters"]["AgreementPageId"];
            };
            cookie?: never;
        };
        /**
         * Read a page of a client's signed agreement
         * @description The page's file. This signed-in read is the only way to it: the file has no address of
         *     its own, public or signed. It is answered `Cache-Control: private, no-store`, and a
         *     client must not keep it in an offline cache.
         */
        get: operations["getClientAgreementPage"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/clients/{clientId}/pickups": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        /** List a client's pickups */
        get: operations["listClientPickups"];
        put?: never;
        /**
         * Record a pickup
         * @description The day the seller took a bag of the client's items ("New pickup"). Items join it as they
         *     are added (`ItemOwnerChoice.pickupId`). A client has at most 500 pickups.
         */
        post: operations["createClientPickup"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/clients/{clientId}/pickups/{pickupId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                pickupId: components["parameters"]["PickupId"];
            };
            cookie?: never;
        };
        get?: never;
        /** Correct a pickup's day */
        put: operations["replaceClientPickup"];
        post?: never;
        /**
         * Delete a pickup
         * @description Only a pickup with no items: `409 invalid_state_transition` while an item came in it (move
         *     those items to another pickup first, with `setItemsOwner`).
         */
        delete: operations["deleteClientPickup"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/clients/{clientId}/next-code": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Set a client's next code
         * @description With `code`: the seller sets the code the client's codes go on from. The client's next
         *     code is then the first one not in use at or after it, and each code after that the first
         *     one not in use again, so a code an item has or a listing still carries is never given
         *     out. Without `code`: the next code follows the highest code on the client's items again,
         *     as it does for a client whose next code was never set. Nothing of an item changes: no
         *     item is given, loses, or changes a code. The client comes back with its `nextCode`,
         *     `nextCodeSet`, and, when codes in use were passed over, `nextCodeNote`.
         */
        put: operations["setClientNextCode"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/item-owners": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Move items to a client or to the seller's own
         * @description Sorts items: each becomes the named client's, or the seller's own. An item that changes
         *     hands loses the code and pickup it had from its former client, and its returned date;
         *     one that stays with its client keeps its code, and takes the named pickup when one is
         *     named. Every item that changes gets a new `version` and an entry in its history. A
         *     listing of the item that was never posted follows its new code; one already posted keeps
         *     the line it was posted with.
         */
        post: operations["setItemsOwner"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/client-code": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Give a client's item its code
         * @description With `code`: the code the seller typed, in the client's own letters; a code another item
         *     of the account has is `409 already_exists`, and the client's next code then follows the
         *     highest number used. Without it: the item takes its client's next code, or keeps the one
         *     it has. `409 invalid_state_transition` for an item that is not a client's. A listing of
         *     the item that was never posted follows the code; one already posted keeps its line.
         */
        put: operations["setItemClientCode"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pickup-clock": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the 90-day clock of the pickups
         * @description Every pickup with its "finish listing by" and "goes back on" days, its days left, and its
         *     items' tally, and the items that need the seller: the heads-up list (unsold from day 75),
         *     the Give back list (unsold when the 90 days ended), and items given back whose listing may
         *     still be live. Read on the seller's today in `timeZone`. With `clientId`, one client's
         *     pickups and items only. The seller's own items have no clock.
         */
        get: operations["getPickupClock"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/pickup-clock/pickups/{pickupId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                pickupId: components["parameters"]["PickupId"];
            };
            cookie?: never;
        };
        /**
         * Get one pickup's clock and its items
         * @description The pickup's dates, days left, and tally, and every item that came in it with its place on
         *     the clock, read on the seller's today in `timeZone`.
         */
        get: operations["getPickupClockPickup"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/items/{itemId}/return": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Mark a client's item as given back
         * @description Records the day the seller handed an unsold item back to its client, and takes its
         *     listings down the way End listing does: each live listing whose End action is available
         *     gets an `end` operation on the operation engine (`ending`), and a listing that cannot be
         *     ended now (a read-only account, a change still in progress, a marketplace Listora cannot
         *     end on) is `left_up`, with the reason. Nothing else reaches a marketplace. Sending it
         *     again for an item already given back keeps its day and tries the listings still live
         *     again. `409 invalid_state_transition` for an item that is not a client's or that sold. An
         *     item given back cannot be listed again until the return is undone.
         */
        post: operations["returnItem"];
        /**
         * Undo marking an item as given back
         * @description For an item marked by mistake: it is on its pickup's clock again and can be listed again.
         *     Nothing is relisted by itself; a listing that was ended stays ended until the seller
         *     relists it. `204` also for an item that was not given back.
         */
        delete: operations["undoItemReturn"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/consignment/terms": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the consignment deal's versions
         * @description The standard deal, then each version the account recorded, by the day it took effect.
         *     `inEffect` marks the one an item sold today in `timeZone` falls under.
         */
        get: operations["listConsignmentTerms"];
        put?: never;
        /**
         * Record a new version of the deal
         * @description Items sold from `effectiveFrom` on fall under it; items sold before keep the terms they
         *     sold under, and a line already paid never changes. A day that already has a version is
         *     `409 already_exists`. `422` for a day outside 2000 to 2100, a threshold not in dollars, or
         *     an unknown `timeZone` (which only says whether the new version is `inEffect` today).
         */
        post: operations["createConsignmentTerms"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/consignment/terms/{termsId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                termsId: components["parameters"]["ConsignmentTermsId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Delete a version of the deal
         * @description Items not paid yet go back to the version before it. Lines already paid stay as they
         *     were paid.
         */
        delete: operations["deleteConsignmentTerms"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/consignment/sales/{saleId}/split": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        /**
         * Get a sale's split
         * @description Each client's item of the sale: what the buyer paid, the fees and shipping taken off
         *     first, then the client's share and the seller's. Each item is tested by itself for the
         *     high-value share, never the order's total. A line on a paid statement is as it was paid.
         */
        get: operations["getSaleSplit"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/consignment/sales/{saleId}/site-payout": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Type the payout the marketplace showed for a sale
         * @description For a sale whose fees Listora only estimates: the payout the marketplace showed for the
         *     whole order stands in for them, shared across the order's items by sale price, so the
         *     lines are final and their statement can be marked paid. Typing it again replaces it.
         *     `409 invalid_state_transition` for a sale with no client's item, one that no longer
         *     stands, one whose fees the marketplace reported itself, or one already on a paid
         *     statement (undo that payout first). `422` for a payout below 0, above the order's sale
         *     prices plus the shipping the buyer paid, or not in dollars.
         */
        put: operations["setSaleSitePayout"];
        post?: never;
        /**
         * Clear the payout typed for a sale
         * @description The sale's lines go back to the estimate. `409 invalid_state_transition` once the sale is
         *     on a paid statement.
         */
        delete: operations["clearSaleSitePayout"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/consignment/clients/{clientId}/statements": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        /**
         * List a client's statements
         * @description The client's open statements, from the first month with an unpaid line through the
         *     current month in `timeZone`, and every statement marked paid; the newest month first.
         */
        get: operations["listClientStatements"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/consignment/clients/{clientId}/statements/{month}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                /** @description The statement's calendar month, `YYYY-MM`. */
                month: components["parameters"]["StatementMonthPath"];
            };
            cookie?: never;
        };
        /**
         * Get a client's statement for a month
         * @description Each item sold, its split, any return of a paid sale taken off, and the total owed. An
         *     open statement is computed from the sales as they are now; a paid one is as it was paid.
         *     `422 validation_failed` for a month after the current one in `timeZone`.
         */
        get: operations["getClientStatement"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/consignment/clients/{clientId}/statements/{month}/payout": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                /** @description The statement's calendar month, `YYYY-MM`. */
                month: components["parameters"]["StatementMonthPath"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Mark a client's statement paid
         * @description Freezes the statement's lines as shown and records the payout of their total, with the
         *     client's payout method as it is now. Listora moves no money: the seller pays the client
         *     by hand. `409 invalid_state_transition` while a line is from estimated fees, when
         *     nothing is owed, or for a month on or before the client's latest paid one;
         *     `409 version_conflict` when the total is no longer `expectedTotal`; `422` for a month or
         *     a `paidOn` after today.
         */
        post: operations["payClientStatement"];
        /**
         * Undo a statement's payout
         * @description For a payout marked by mistake: the statement is open again and its lines are computed
         *     from the sales as they are now. Only the client's latest paid statement can be undone
         *     (`409 invalid_state_transition` for an earlier one).
         */
        delete: operations["undoClientStatementPayout"];
        options?: never;
        head?: never;
        /**
         * Correct a paid statement's day or note
         * @description The seller corrects the day she paid the client, or the payout's note, without undoing
         *     the payout. The amount paid, the method, and the statement's lines stay as they were
         *     paid. `404` for a month with no paid statement; `422` for a `paidOn` after today.
         */
        patch: operations["correctClientStatementPayout"];
        trace?: never;
    };
    "/v1/consignment/payday": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get what every client is owed for a month
         * @description Each client's statement for the month, by client number, and the totals owed and already
         *     paid. `422 validation_failed` for a month after the current one in `timeZone`.
         */
        get: operations["getPayday"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/consignment/take-home": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the seller's take-home for a month
         * @description What the seller keeps of the clients' items sold in the month, plus the profit of the
         *     seller's own items, minus the month's supplies. `422 validation_failed` for a month after
         *     the current one in `timeZone`.
         */
        get: operations["getTakeHome"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/consignment/supplies": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get a month's supplies log
         * @description The month's supplies expenses, their total, and how often the seller restocks. A
         *     purchase is added with `createExpense` under the log's `category` and removed with
         *     `deleteExpense`.
         */
        get: operations["getSuppliesLog"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/backups/small": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the small backup, the one to email
         * @description The seller's records as spreadsheet files, for a backup small enough to email: the items,
         *     the sales, each client's money and statements, the deal, the expenses, and the seller's
         *     take-home by month. A client is named by number ("Client 1") and an item by its code
         *     only: no client's name, phone, email, payout handle, or payout note is in any file, so the
         *     backup can be mailed and passed on. The app zips `files` as `fileName`. Days are counted
         *     in `timeZone`. `422 validation_failed` for an unknown `timeZone`.
         */
        get: operations["getSmallBackup"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/backups/full": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get the full backup, the one to lock and save
         * @description Everything in the small backup, plus the clients' details (name, phone, email, how they
         *     are paid), the pickups, each item's description, and `photos`: every photo of the items
         *     the seller still has, each with the path it takes in the backup. The app downloads the
         *     photos, zips them with `files` as `fileName`, and locks the zip with a password the seller
         *     chooses (AES-256, the standard password-protected zip, which opens without Listora). The
         *     password never reaches the server. Days are counted in `timeZone`.
         *     `422 validation_failed` for an unknown `timeZone`.
         */
        get: operations["getFullBackup"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/client-updates": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List the clients and who is due an update
         * @description Every client with the update in one line, whether they are due one, and the latest line of
         *     their sent log. The ones due come first. Days are counted in `timeZone`.
         */
        get: operations["listClientUpdates"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/client-updates/{clientId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        /**
         * Get the update written for a client
         * @description The message as a text and as an email, written from the client's sales, statement, and
         *     items as they are now, with the ways the client can be reached and their sent log.
         *     Listora sends nothing: the app opens the message addressed to the client and the seller
         *     sends it.
         */
        get: operations["getClientUpdate"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/client-updates/{clientId}/channel": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        get?: never;
        /**
         * Choose how a client gets their update
         * @description A text or an email, kept for the client until it is chosen again. `422` when the client's
         *     profile has no phone number for `text`, or no email address for `email`.
         */
        put: operations["setClientUpdateChannel"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/client-updates/{clientId}/sent": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Record that the seller sent a client their update
         * @description Adds today in `timeZone` to the client's sent log, after the seller sent the text or the
         *     email the app opened, or said they sent the update another way. The client is then no
         *     longer due one. Listora keeps the day and the way, never the words.
         */
        post: operations["recordClientUpdateSent"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/client-updates/{clientId}/sent/{sentId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                sentId: components["parameters"]["ClientUpdateSentId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /**
         * Take a line off a client's sent log
         * @description For an update marked sent by mistake; the client is due again as if it never went.
         */
        delete: operations["deleteClientUpdateSent"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /**
         * Format: uuid
         * @description Server-generated UUID.
         */
        Id: string;
        /**
         * Format: date-time
         * @description RFC 3339 timestamp in UTC.
         */
        Timestamp: string;
        /** @description Account prefix, a dash, and a zero-padded gapless number, for example `AJ-000184`. */
        Sku: string;
        /**
         * @description ISO 4217 code. Listora launches US-only, so USD is the only currency for now.
         * @enum {string}
         */
        CurrencyCode: "USD";
        /** @description An amount in integer minor units (cents) plus a currency. Never a floating-point amount. */
        Money: {
            /**
             * Format: int64
             * @description Integer minor units, for example 3400 for $34.00.
             */
            amountCents: number;
            currency: components["schemas"]["CurrencyCode"];
        };
        /**
         * @description A `KnownMarketplace`, or a marketplace added after this client was built. Clients show
         *     an unknown marketplace generically (its raw id and the server's `statusDisplay`).
         */
        Marketplace: components["schemas"]["KnownMarketplace"];
        /** @enum {string} */
        KnownMarketplace: "ebay" | "depop" | "poshmark" | "mercari" | "vinted";
        /**
         * @description A `KnownIntegrationMode`, or a mode added after this client was built. Clients offer
         *     nothing that depends on an unknown mode.
         */
        IntegrationMode: components["schemas"]["KnownIntegrationMode"];
        /**
         * @description `api`: Listora acts through the marketplace's official API and verifies by read-back.
         *     `automation`: Listora's browser runner, or the iPhone app (`execution`), acts in the
         *     seller's own marketplace session (where the marketplace permits it and has no API) and
         *     verifies by read-back through that session. `assisted`: Listora prepares the work and the user does the final step in the
         *     marketplace app, then confirms.
         * @enum {string}
         */
        KnownIntegrationMode: "api" | "automation" | "assisted";
        /**
         * @description A `KnownStatusTone`, or a tone added after this client was built. Clients style an
         *     unknown tone like `neutral` and still show the `label`.
         */
        StatusTone: components["schemas"]["KnownStatusTone"];
        /**
         * @description How to style a status. `success` is used only for states verified by an API read-back
         *     or confirmed by the user.
         * @enum {string}
         */
        KnownStatusTone: "success" | "in_progress" | "checking" | "failed" | "action_needed" | "neutral";
        /**
         * @description Server-rendered honest status, for example `Active (confirmed by eBay)`,
         *     `Delisting... retry 2 of 6`, `Delist failed - Retry`, `Checking...`,
         *     `Action needed - delist on Poshmark`, or `Done (you confirmed)`. Clients show
         *     `label` as given and never compute success themselves.
         */
        StatusDisplay: {
            tone: components["schemas"]["StatusTone"];
            label: string;
            /** @description Extra context, for example the marketplace's error text. */
            detail?: string;
        };
        /**
         * @description `marketplace_api`: confirmed by a read-back from the marketplace (its API, or the automated browser session). `user_confirmation`: the user confirmed an assisted task.
         * @enum {string}
         */
        VerificationMethod: "marketplace_api" | "user_confirmation";
        /** @description How and when the current state was established. Absent when it is not verified. */
        Verification: {
            method: components["schemas"]["VerificationMethod"];
            verifiedAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description A `KnownProvenance`, or a source added after this client was built. Clients treat an
         *     unknown source as not entered by the user (highlight it for review).
         */
        Provenance: components["schemas"]["KnownProvenance"];
        /**
         * @description Where a field value came from: `marketplace` is a listing Listora imported from the
         *     seller's marketplace account.
         * @enum {string}
         */
        KnownProvenance: "ai" | "ocr" | "barcode" | "user" | "marketplace";
        /** @description The body of every error response. */
        ErrorResponse: {
            error: components["schemas"]["ApiError"];
        };
        ApiError: {
            code: components["schemas"]["ErrorCode"];
            /** @description User-readable explanation, safe to show as is. Never contains secrets. */
            message: string;
            /**
             * @description True when the same request may succeed later without changes. Retry it with the
             *     same `Idempotency-Key`, after `retryAfterSeconds` when present.
             */
            retryable: boolean;
            /** Format: int32 */
            retryAfterSeconds?: number;
            /** @description Correlates with server logs; show it in support views. */
            requestId: string;
            /** @description Per-field problems for `validation_failed`. */
            fieldErrors?: components["schemas"]["FieldError"][];
        };
        FieldError: {
            /** @description Dotted path into the request body, for example `details.title` or `variant.price`. */
            field: string;
            message: string;
        };
        /**
         * @description A `KnownErrorCode`, or a code added after this client was built. Clients must handle
         *     unknown codes by using `message` and `retryable`, so new codes never break decoding.
         */
        ErrorCode: components["schemas"]["KnownErrorCode"];
        /**
         * @description HTTP status per code: `invalid_request` 400; `unauthenticated` 401; `quota_exceeded`
         *     402; `forbidden` 403; `not_found` 404; `version_conflict`, `invalid_state_transition`,
         *     `already_exists`, `idempotency_key_in_progress`, `upload_incomplete`,
         *     `upload_expired`, `marketplace_not_connected`, `marketplace_reauth_required`,
         *     `marketplace_action_unavailable`, `app_update_required`, `pack_refused`,
         *     `connection_read_only` 409; `payload_too_large` 413; `validation_failed`,
         *     `idempotency_key_reused` 422; `rate_limited`, `ai_budget_exceeded` 429;
         *     `internal_error` 500; `service_unavailable` 503. `marketplace_authorization_denied`
         *     and `marketplace_authorization_failed` appear only inside a failed
         *     `ConnectionAuthorization`.
         * @enum {string}
         */
        KnownErrorCode: "invalid_request" | "unauthenticated" | "quota_exceeded" | "forbidden" | "not_found" | "version_conflict" | "invalid_state_transition" | "already_exists" | "idempotency_key_in_progress" | "upload_incomplete" | "upload_expired" | "marketplace_not_connected" | "marketplace_reauth_required" | "marketplace_action_unavailable" | "app_update_required" | "pack_refused" | "connection_read_only" | "payload_too_large" | "validation_failed" | "idempotency_key_reused" | "rate_limited" | "ai_budget_exceeded" | "internal_error" | "service_unavailable" | "marketplace_authorization_denied" | "marketplace_authorization_failed";
        AccountDeletion: {
            deletedAt: components["schemas"]["Timestamp"];
            /** @description One entry per API marketplace connection the account had; assisted connections hold no access. */
            marketplaceAccess: components["schemas"]["MarketplaceAccessRevocation"][];
        };
        MarketplaceAccessRevocation: {
            marketplace: components["schemas"]["Marketplace"];
            /** @description The seller's name on the marketplace. */
            displayName?: string;
            /**
             * @description True only when the marketplace had confirmed, before the deletion, that Listora's
             *     access is revoked. False means it is not confirmed, so the user must revoke it
             *     manually in the marketplace's settings (Listora also keeps asking the marketplace
             *     for up to 7 days when it still holds the connection's tokens).
             */
            revoked: boolean;
        };
        /** @description The signed-in person as Settings shows them. */
        Profile: {
            /** @description The email the person signs in with; absent when the sign-in provider gave none. */
            email?: string;
            /** @description The name the person goes by. */
            displayName?: string;
            /** @description The business the account sells as. */
            businessName?: string;
        };
        /** @description Both names; one left out is cleared. */
        ProfileReplace: {
            displayName?: string;
            businessName?: string;
        };
        /**
         * @description The seller's listing layout: how the item analysis writes the account's listing copy, as
         *     instructions for the model in the seller's words. A seller's own layout is used on Depop, on
         *     Poshmark, and on Vinted, each as far as its form allows. Listora's default (a title line with
         *     the size and a color emoji, a lead, a styling suggestion, a details list, the condition with
         *     every flaw, and 3 hashtags) is used on Depop and Poshmark. The schema and its `depop` fields
         *     keep the names they had when the layout shaped the Depop draft only.
         */
        DescriptionStyle: {
            /**
             * @description The layout in use, written in Depop's terms: the seller's own, which Depop, Poshmark, and
             *     Vinted listings follow, or Listora's default, which Depop and Poshmark listings follow.
             */
            depop: string;
            /** @description True when `depop` is Listora's default, because the seller never saved their own. */
            depopIsDefault: boolean;
            /**
             * @description The layouts Listora offers as a starting point, its default first. Saving a layout's
             *     `depop` makes it the seller's own layout (the default's goes back to Listora's default),
             *     and the seller can edit it from there. The layout in use is one of these while its
             *     `depop` equals that layout's, word for word.
             */
            layouts: components["schemas"]["DescriptionStyleLayout"][];
        };
        /**
         * @description The seller's own listing layout, used on Depop, Poshmark, and Vinted; one left out goes back
         *     to Listora's default.
         */
        DescriptionStyleReplace: {
            depop?: string;
        };
        /** @enum {string} */
        HealthCheckStatus: "ok" | "unavailable";
        HealthLive: {
            status: components["schemas"]["HealthCheckStatus"];
        };
        HealthReady: {
            status: components["schemas"]["HealthCheckStatus"];
            checks: {
                database: components["schemas"]["HealthCheckStatus"];
            };
        };
        /**
         * @description A `KnownItemStatus`, or a status added after this client was built. Clients show an
         *     unknown status generically and offer no status-specific action for it.
         */
        ItemStatus: components["schemas"]["KnownItemStatus"];
        /**
         * @description `draft` and `ready` are set by the user; `archived` by the user for an item with no
         *     live listing. `listed`, `sold_pending_delist`, `sold`, and `shipped` are set by the
         *     server from listings and sales. An archived item can be set back to either `draft` or
         *     `ready` only if it was `draft` or `ready` when it was archived and has never been sold;
         *     otherwise the server answers `409 invalid_state_transition` and the item stays
         *     archived.
         *     `Item` and `ItemSummary` report an item whose sale shipped as `sold`: a sold item reads
         *     sold wherever it is listed or opened, and its sale says whether it shipped
         *     (`saleSummary.saleStatus`). `shipped` is still what the server stores, and what the
         *     `listItems` `status` filter goes by.
         * @enum {string}
         */
        KnownItemStatus: "draft" | "ready" | "listed" | "sold_pending_delist" | "sold" | "shipped" | "archived";
        /**
         * @description The item statuses a client may set directly.
         * @enum {string}
         */
        UserSettableItemStatus: "draft" | "ready" | "archived";
        /**
         * @description The order of `listItems`. Every order ends with the newest added first, so items that tie
         *     keep one order from page to page.
         *     `added_newest`: newest added first (the default). `listed_newest` and `listed_oldest`: by
         *     when the item was first listed on any marketplace (`listed_oldest` is the longest listed
         *     first); items never listed come last. `price_high` and `price_low`: by list price; items
         *     without one come last. `stale_first`: items still for sale (draft, ready, listed, and not
         *     given back to a client) that have waited longest first, aged from the purchase date or,
         *     without one, from when the item was added; sold, archived, and given-back items come after
         *     them. `profit_high`: by profit at list price (list price minus cost, a haul's share
         *     included), before fees and shipping; items without a price or cost come last. `name_az`: by
         *     title, A to Z, ignoring case; untitled items come last.
         *     `client`: every client's items by the client's number ("Client 1" first), each client's by
         *     client code; then the seller's own items, then the ones not sorted yet. `client_code`: by
         *     client code, its letters A to Z and then its number (`JR999` before `JR1000`); items without
         *     a code come last.
         *     An owner's page: a list held to an owner (`ownership` or `clientId`) in `client_code`,
         *     `client`, or `added_newest` keeps what is still for sale first, in that order; then what
         *     sold, the newest sale first; then what was given back to its client or archived, in that
         *     order again. Under `client` each client's items stay together. The other orders, and a list
         *     of every owner's items, are as described above.
         * @enum {string}
         */
        ItemSort: "added_newest" | "listed_newest" | "listed_oldest" | "price_high" | "price_low" | "stale_first" | "profit_high" | "name_az" | "client" | "client_code";
        /**
         * @description Canonical condition; each marketplace adapter maps it to that marketplace's values.
         * @enum {string}
         */
        ItemCondition: "new_with_tags" | "new_without_tags" | "new_with_defects" | "pre_owned_excellent" | "pre_owned_good" | "pre_owned_fair";
        /** @enum {string} */
        MeasurementUnit: "in" | "cm";
        Measurement: {
            /** @description Canonical name, for example `pit_to_pit`, `length`, `inseam`. */
            name: string;
            value: number;
            unit: components["schemas"]["MeasurementUnit"];
        };
        /**
         * @description A `KnownItemOwnership`, or a kind added after this client was built. Clients show an item
         *     of an unknown kind with the unsorted ones.
         */
        ItemOwnership: components["schemas"]["KnownItemOwnership"];
        /**
         * @description Whose an item is (docs/features/clients.md). `own`: the seller's own stock. `client`: sold
         *     for a client, `Item.client`. `unsorted`: not said yet, which is every item from before
         *     clients and any item created without an `owner`; the app lists these under "To sort" until
         *     the seller moves each one (`setItemsOwner`).
         * @enum {string}
         */
        KnownItemOwnership: "unsorted" | "own" | "client";
        /**
         * @description The kinds a client may choose; an item is never moved back to `unsorted`.
         * @enum {string}
         */
        SettableItemOwnership: "own" | "client";
        /**
         * @description The code the seller sees on a client's item: the client's letters and a number of the
         *     client's own, `JR044` (three digits, more from `JR1000` on). Unique in the account. The
         *     item's `sku` stays the system's own code, which the app no longer shows.
         */
        ClientCode: string;
        /**
         * @description Whose an item is to be: the seller's own, or a client's and, when it is known, the pickup
         *     it came in.
         */
        ItemOwnerChoice: {
            ownership: components["schemas"]["SettableItemOwnership"];
            /**
             * @description The client; required with `client`, and `422` with `own`. An id that is not a client
             *     of this account is `422`.
             */
            clientId?: components["schemas"]["Id"];
            /** @description The pickup the item came in: one of that client's, otherwise `422`. Only with `client`. */
            pickupId?: components["schemas"]["Id"];
        };
        /** @description The client an item is sold for, as lists and the item screen name them. */
        ItemClient: {
            id: components["schemas"]["Id"];
            /**
             * Format: int32
             * @description The client's number, as in "Client 1".
             */
            number: number;
            name: string;
            codeLetters: components["schemas"]["ClientCodeLetters"];
            color: components["schemas"]["ClientColor"];
        };
        /** @description The pickup a client's item came in. */
        ItemPickup: {
            id: components["schemas"]["Id"];
            /** Format: date */
            pickedUpOn: string;
        };
        /**
         * @description Every user-editable property of an item. All are optional: a property that is absent
         *     has no value. `replaceItem` replaces this object as a whole.
         */
        ItemDetails: {
            title?: string;
            description?: string;
            brand?: string;
            productName?: string;
            styleNumber?: string;
            /** @description Registered identification number from the care tag. */
            rnNumber?: string;
            /** @description UPC or EAN digits, checksum-validated by the server. */
            upc?: string;
            /** @description Canonical department, for example `women`, `men`, `kids`, `unisex`. */
            department?: string;
            /**
             * @description Canonical taxonomy path `<category>/<subcategory>`, for example
             *     `clothing/tops/t_shirts` (`CATEGORY_TREE` in @listora/analysis).
             */
            category?: string;
            /** @description The size as printed, for example `M` or `32x30`. */
            sizeLabel?: string;
            /**
             * @description How to read `sizeLabel`: `letter` (XS to XXXL), `numeric`, `waist_inseam`
             *     (`32x30`), `us`, `uk`, or `eu` (labeled on the tag), or `one_size`.
             */
            sizeSystem?: string;
            colors?: string[];
            pattern?: string;
            materials?: string[];
            condition?: components["schemas"]["ItemCondition"];
            conditionNotes?: string;
            flaws?: string[];
            keywords?: string[];
            measurements?: components["schemas"]["Measurement"][];
            listPrice?: components["schemas"]["Money"];
            floorPrice?: components["schemas"]["Money"];
            cost?: components["schemas"]["Money"];
            /** Format: date */
            purchaseDate?: string;
            purchaseSource?: string;
            /**
             * Format: int32
             * @default 1
             */
            quantity: number;
            /** @description The storage location where the item is kept (for example a bin or shelf). */
            storageLocationId?: components["schemas"]["Id"];
            /** @description The analysis whose proposals the user accepted; see `Item.fieldProvenance`. */
            acceptedAnalysisId?: components["schemas"]["Id"];
        };
        ItemCreate: {
            details?: components["schemas"]["ItemDetails"];
            /**
             * @description Whose the item is. A client's item takes the client's next code (`Item.clientCode`) in
             *     the same transaction. Left out, the item is `unsorted` and waits under "To sort".
             */
            owner?: components["schemas"]["ItemOwnerChoice"];
            /**
             * @description A key the caller makes up for this one item and keeps for as long as it may send the
             *     request again (the app derives it from its draft). When an item of the account was
             *     created with the same key, the answer is that item as it is now, with `201`, and nothing
             *     is created or changed, whatever else the request says: no second item, no second SKU,
             *     and no second client code, however long after the first request. The `Idempotency-Key`
             *     alone does that for 24 hours; this key is kept with the item, so a request whose answer
             *     was lost can be sent again days later. Left out, every request the `Idempotency-Key`
             *     does not replay creates an item.
             */
            creationKey?: string;
        };
        ItemReplace: {
            /**
             * Format: int64
             * @description The `version` the client last read (optimistic lock).
             */
            expectedVersion: number;
            status?: components["schemas"]["UserSettableItemStatus"];
            details: components["schemas"]["ItemDetails"];
        };
        Item: {
            id: components["schemas"]["Id"];
            sku: components["schemas"]["Sku"];
            status: components["schemas"]["ItemStatus"];
            /**
             * Format: int64
             * @description Increases on every change; send it back as `expectedVersion`.
             */
            version: number;
            details: components["schemas"]["ItemDetails"];
            /**
             * @description Read-only: where each detail came from, keyed by property name, for example
             *     `{"brand": "ocr"}`. The server owns it and clients never send it. A detail whose
             *     value equals the accepted analysis's value keeps that analysis's source; any other
             *     detail written through the API is `user`.
             */
            fieldProvenance?: {
                [key: string]: components["schemas"]["Provenance"];
            };
            /** @description Read-only; the location `details.storageLocationId` refers to. */
            storageLocation?: components["schemas"]["StorageLocationSummary"];
            /**
             * @description Read-only; the haul the item is part of. Its `details.cost` is then its share of the
             *     haul, which only the haul changes (`replaceHaul`, `addHaulItems`, `removeHaulItem`).
             */
            haul?: components["schemas"]["Haul"];
            /** @description Read-only; whose the item is. The server always sends it; `setItemsOwner` changes it. */
            ownership?: components["schemas"]["ItemOwnership"];
            /** @description Read-only; the client the item is sold for. Present exactly with `client`. */
            client?: components["schemas"]["ItemClient"];
            /**
             * @description Read-only; the code the seller sees, once the item has one (`setItemClientCode`). Only
             *     a client's item has one.
             */
            clientCode?: components["schemas"]["ClientCode"];
            /** @description Read-only; the pickup the item came in, when the seller named one. */
            pickup?: components["schemas"]["ItemPickup"];
            /**
             * Format: date
             * @description Read-only; the day the seller gave the unsold item back to its client. From then on the
             *     item is not stock: it keeps its `status`, and shows as returned on this day instead.
             */
            returnedOn?: string;
            /** @description In display order; the first is the cover. */
            photos: components["schemas"]["Photo"][];
            listings: components["schemas"]["Listing"][];
            /**
             * @description Read-only; the listings of the item the seller said are the same garment, each with the
             *     words that say so and how to undo it. Only from `getItem` and other full items; absent
             *     when there is none.
             */
            sameItemAnswers?: components["schemas"]["SameItemAnswer"][];
            saleSummary?: components["schemas"]["ItemSaleSummary"];
            /**
             * @description The delist run of the item's latest sale (the "Sold" banner and the delist results),
             *     once the item has sold. Absent for an item that never sold.
             */
            delistRun?: components["schemas"]["DelistRun"];
            /** @description The item's newest double sale that is still open; absent when there is none. */
            doubleSale?: components["schemas"]["DoubleSale"];
            relistPrompt?: components["schemas"]["ItemRelistPrompt"];
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        /** @description Where an item is kept. */
        StorageLocationSummary: {
            id: components["schemas"]["Id"];
            /** @description The short code printed on the bin or shelf, for example `B-12`. */
            code: string;
            /** @description For example "Garage shelf 3, bin 12". */
            label: string;
        };
        /**
         * @description The item's sale was canceled or returned and the seller has not decided whether to
         *     relist it. The app asks, with the options in the sale's `items[].relist`.
         */
        ItemRelistPrompt: {
            saleId: components["schemas"]["Id"];
            /** @description `canceled` or `returned`. */
            saleStatus: components["schemas"]["SaleStatus"];
            soldOn: components["schemas"]["Marketplace"];
        };
        /**
         * @description Read-only result of the item's sale. Present only when the item has sold (status
         *     `sold_pending_delist`, `sold`, or `shipped`). For an item sold in a bundle, the
         *     order's fees and shipping cost are split across its items in proportion to each
         *     item's `salePrice`. A value is absent until it is known.
         */
        ItemSaleSummary: {
            saleId: components["schemas"]["Id"];
            soldOn?: components["schemas"]["Marketplace"];
            saleStatus?: components["schemas"]["SaleStatus"];
            /** @description True while any of the sale's fees is an estimate; `netProceeds` and `profit` are estimates then. */
            feesEstimated?: boolean;
            shipBy?: components["schemas"]["Timestamp"];
            /**
             * @description Where the item's order stands, and what the seller can do about it from the item's page:
             *     pack it, say it shipped, or take either back. Absent as in `Sale.fulfillment`.
             */
            fulfillment?: components["schemas"]["SaleFulfillment"];
            soldAt: components["schemas"]["Timestamp"];
            salePrice: components["schemas"]["Money"];
            /** @description This item's share of the sale's `netProceeds`. */
            netProceeds?: components["schemas"]["Money"];
            /** @description This item's share of `netProceeds`, minus its share of `shippingCost`, minus its `cost`. */
            profit?: components["schemas"]["Money"];
            /**
             * Format: int64
             * @description Return on investment, `profit` divided by the item's `cost`, in basis points
             *     (12550 is 125.5%). Absent when `profit` is absent or the cost is zero.
             */
            roiBasisPoints?: number;
        };
        ItemChangeWaitResult: {
            /**
             * @description `true` when the item's operations differ from those `after` stood for (read the item
             *     again), `false` when the wait ran out with no change.
             */
            changed: boolean;
            /** @description The item's operations as of this answer; the next wait's `after`. */
            token: string;
        };
        /** @description The item as shown in inventory lists. */
        ItemSummary: {
            id: components["schemas"]["Id"];
            sku: components["schemas"]["Sku"];
            status: components["schemas"]["ItemStatus"];
            title?: string;
            brand?: string;
            sizeLabel?: string;
            listPrice?: components["schemas"]["Money"];
            coverPhoto?: components["schemas"]["Photo"];
            listings: components["schemas"]["ListingStatusSummary"][];
            /** @description Whose the item is. The server always sends it. */
            ownership?: components["schemas"]["ItemOwnership"];
            /** @description The client the item is sold for. Present exactly with `client`. */
            client?: components["schemas"]["ItemClient"];
            /**
             * @description The code the seller sees, once the item has one (`setItemClientCode`). Only
             *     a client's item has one.
             */
            clientCode?: components["schemas"]["ClientCode"];
            /** @description The pickup the item came in, when the seller named one. */
            pickup?: components["schemas"]["ItemPickup"];
            /**
             * Format: date
             * @description The day the seller gave the unsold item back to its client. From then on the item is
             *     not stock: it keeps its `status`, and shows as returned on this day instead.
             */
            returnedOn?: string;
            /**
             * @description What the item sold for and when, once it has sold (status `sold_pending_delist`, `sold`,
             *     or `shipped`) and its sale is recorded.
             */
            sale?: components["schemas"]["ItemSummarySale"];
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description A sold item's sale as a list shows it: the newest of its sales that stands (not canceled,
         *     not returned by the buyer). The item's own answer says the rest (`Item.saleSummary`).
         */
        ItemSummarySale: {
            soldOn?: components["schemas"]["Marketplace"];
            soldAt: components["schemas"]["Timestamp"];
            /** @description What this item sold for, before fees and shipping. */
            salePrice: components["schemas"]["Money"];
        };
        ItemPage: {
            data: components["schemas"]["ItemSummary"][];
            /** @description Present when there are more results. */
            nextCursor?: string;
            /**
             * Format: int32
             * @description How many items the request's filters and search leave in all, whatever the page
             *     (`cursor`, `until`, and `limit` do not change it). Only in an answer asked for with
             *     `includeTotal`.
             */
            total?: number;
        };
        /** @enum {string} */
        PhotoRole: "front" | "back" | "tag" | "flaw" | "detail";
        /**
         * @description `processing` until the derived images exist; `failed` when the file is not a usable image.
         * @enum {string}
         */
        PhotoStatus: "processing" | "ready" | "failed";
        /**
         * @description JPEG only: the server's image pipeline cannot decode HEIC, so clients convert photos to
         *     JPEG when they resize them.
         * @enum {string}
         */
        ImageContentType: "image/jpeg";
        /** @description A text line recognized on the device (Vision). */
        OcrLine: {
            text: string;
            confidence: number;
        };
        /** @description A barcode detected on the device. */
        Barcode: {
            /** @description For example `ean13`, `upce`, `qr`. */
            symbology: string;
            payload: string;
        };
        /** @description Unguessable URLs of the derived images; present only when the photo is `ready`. */
        PhotoUrls: {
            /**
             * Format: uri
             * @description 640 px long edge; the app's lists and grids.
             */
            thumbnail: string;
            /**
             * Format: uri
             * @description 1600 px long edge; what marketplaces fetch, and the app's item screen.
             */
            listing: string;
        };
        Photo: {
            id: components["schemas"]["Id"];
            itemId: components["schemas"]["Id"];
            /** Format: int32 */
            position: number;
            role: components["schemas"]["PhotoRole"];
            status: components["schemas"]["PhotoStatus"];
            /** Format: int32 */
            width: number;
            /** Format: int32 */
            height: number;
            sha256: components["schemas"]["Sha256"];
            urls?: components["schemas"]["PhotoUrls"];
            /** @description Why the file is not a usable image, for the user; present only when `status` is `failed`. */
            failureReason?: string;
            ocrLines: components["schemas"]["OcrLine"][];
            barcodes: components["schemas"]["Barcode"][];
            createdAt: components["schemas"]["Timestamp"];
        };
        PhotoList: {
            data: components["schemas"]["Photo"][];
        };
        PhotoCreate: {
            uploadFileId: components["schemas"]["Id"];
            role: components["schemas"]["PhotoRole"];
            /**
             * Format: int32
             * @description Insert position; appended when absent.
             */
            position?: number;
            /** Format: int32 */
            width?: number;
            /** Format: int32 */
            height?: number;
            ocrLines?: components["schemas"]["OcrLine"][];
            barcodes?: components["schemas"]["Barcode"][];
        };
        PhotoUpdate: {
            role: components["schemas"]["PhotoRole"];
        };
        PhotoOrder: {
            photoIds: components["schemas"]["Id"][];
        };
        /** @description Lowercase hex SHA-256 of the file bytes. */
        Sha256: string;
        UploadFileCreate: {
            contentType: components["schemas"]["ImageContentType"];
            /**
             * Format: int64
             * @description At most 20 MiB.
             */
            byteSize: number;
            sha256: components["schemas"]["Sha256"];
        };
        UploadSessionCreate: {
            files: components["schemas"]["UploadFileCreate"][];
        };
        /**
         * @description `pending`: bytes not received yet. `uploaded`: bytes received and verified. `attached`: used by a photo.
         * @enum {string}
         */
        UploadFileStatus: "pending" | "uploaded" | "attached";
        HttpHeader: {
            name: string;
            value: string;
        };
        /** @description Where and how to send one file's bytes. Send exactly these headers. */
        UploadTarget: {
            /** @enum {string} */
            method: "PUT";
            /** Format: uri */
            url: string;
            headers: components["schemas"]["HttpHeader"][];
            expiresAt: components["schemas"]["Timestamp"];
        };
        UploadFile: {
            id: components["schemas"]["Id"];
            status: components["schemas"]["UploadFileStatus"];
            contentType: components["schemas"]["ImageContentType"];
            /** Format: int64 */
            byteSize: number;
            sha256: components["schemas"]["Sha256"];
            upload?: components["schemas"]["UploadTarget"];
        };
        UploadSession: {
            id: components["schemas"]["Id"];
            expiresAt: components["schemas"]["Timestamp"];
            /** @description In the order of the request's `files`. `upload` is present only for `pending` files. */
            files: components["schemas"]["UploadFile"][];
            createdAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description `fast`: the default low-cost model. `premium`: "Identify harder", counted against the plan quota.
         * @enum {string}
         */
        AnalysisTier: "fast" | "premium";
        /** @enum {string} */
        AnalysisStatus: "queued" | "running" | "completed" | "failed";
        /**
         * @description A `KnownAnalysisProvenance`, or a source added after this client was built. Clients
         *     treat an unknown source like `ai`.
         */
        AnalysisProvenance: components["schemas"]["KnownAnalysisProvenance"];
        /**
         * @description Where an analyzed value came from (users are not a source inside an analysis).
         * @enum {string}
         */
        KnownAnalysisProvenance: "ai" | "ocr" | "barcode";
        /** @description 0 to 1. Clients highlight low-confidence fields for review. */
        Confidence: number;
        AnalyzedText: {
            value: string;
            confidence: components["schemas"]["Confidence"];
            provenance: components["schemas"]["AnalysisProvenance"];
        };
        AnalyzedTextList: {
            values: string[];
            confidence: components["schemas"]["Confidence"];
            provenance: components["schemas"]["AnalysisProvenance"];
        };
        AnalyzedCondition: {
            value: components["schemas"]["ItemCondition"];
            confidence: components["schemas"]["Confidence"];
            provenance: components["schemas"]["AnalysisProvenance"];
        };
        /** @description Proposed item details; a property is absent when the analysis found nothing. */
        AnalyzedDetails: {
            title?: components["schemas"]["AnalyzedText"];
            description?: components["schemas"]["AnalyzedText"];
            brand?: components["schemas"]["AnalyzedText"];
            productName?: components["schemas"]["AnalyzedText"];
            styleNumber?: components["schemas"]["AnalyzedText"];
            rnNumber?: components["schemas"]["AnalyzedText"];
            upc?: components["schemas"]["AnalyzedText"];
            department?: components["schemas"]["AnalyzedText"];
            category?: components["schemas"]["AnalyzedText"];
            sizeLabel?: components["schemas"]["AnalyzedText"];
            sizeSystem?: components["schemas"]["AnalyzedText"];
            colors?: components["schemas"]["AnalyzedTextList"];
            pattern?: components["schemas"]["AnalyzedText"];
            materials?: components["schemas"]["AnalyzedTextList"];
            condition?: components["schemas"]["AnalyzedCondition"];
            conditionNotes?: components["schemas"]["AnalyzedText"];
            flaws?: components["schemas"]["AnalyzedTextList"];
            keywords?: components["schemas"]["AnalyzedTextList"];
        };
        /**
         * @description Marketplace-specific copy written by the analysis, within that marketplace's limits:
         *     eBay and Poshmark titles up to 80 characters, a Poshmark description up to 1,500, and
         *     a Mercari title and description up to 80 and 1,000. Depop has no title (this one is a
         *     short headline); its `description` and `hashtags` (up to 5, without the `#`) together
         *     fit Depop's 1,000 characters once the hashtags are appended on their own line.
         */
        VariantSuggestion: {
            marketplace: components["schemas"]["Marketplace"];
            title: string;
            description: string;
            hashtags?: string[];
        };
        AnalysisResult: {
            details: components["schemas"]["AnalyzedDetails"];
            variants: components["schemas"]["VariantSuggestion"][];
            priceEstimate?: components["schemas"]["AiPriceEstimate"];
            /**
             * @description True when a fast analysis suggests "Identify harder": its brand or product is
             *     uncertain, the item looks designer or vintage, or the model asked for it. Always
             *     false for a premium analysis.
             */
            needsEscalation: boolean;
            escalationReason?: string;
        };
        /**
         * @description Why the analysis failed. Starting or escalating it again queues it again; `retryable`
         *     says whether that may succeed without changing anything (for example after a
         *     provider outage), as opposed to needing other photos or a plan change.
         */
        AnalysisFailure: {
            /**
             * @description Stable snake_case, for example `invalid_output` (the AI's answer broke the schema
             *     twice), `rate_limited`, `ai_budget_exceeded`, `quota_exceeded`, `photo_set_changed`.
             */
            code: string;
            /** @description Safe to show to the user. */
            message: string;
            retryable: boolean;
        };
        Analysis: {
            id: components["schemas"]["Id"];
            itemId: components["schemas"]["Id"];
            photoSetHash: components["schemas"]["Sha256"];
            tier: components["schemas"]["AnalysisTier"];
            status: components["schemas"]["AnalysisStatus"];
            result?: components["schemas"]["AnalysisResult"];
            failure?: components["schemas"]["AnalysisFailure"];
            /** @description For a `premium` analysis, the fast analysis it escalates. */
            escalatedFromAnalysisId?: components["schemas"]["Id"];
            /** @description For a fast analysis, the premium analysis that escalates it, once started. */
            escalationAnalysisId?: components["schemas"]["Id"];
            createdAt: components["schemas"]["Timestamp"];
            /** @description When the analysis completed or failed. */
            completedAt?: components["schemas"]["Timestamp"];
        };
        AnalysisApply: {
            /**
             * Format: int64
             * @description The item `version` the client last read (optimistic lock).
             */
            expectedVersion: number;
        };
        /**
         * @description A `KnownItemBatchItemState`, or a state added after this client was built. Clients show
         *     an unknown state's `statusDisplay` as given and never treat it as saved.
         */
        ItemBatchItemState: components["schemas"]["KnownItemBatchItemState"];
        /**
         * @description Where a batch item is: `uploading` (the app has not submitted it yet), `preparing_photos`
         *     (the server is processing its photos), `analyzing`, `ready_for_review` (analyzed, waiting
         *     for the seller), `saved` (the seller saved it; its status is no longer `draft`), or
         *     `failed` (see `problem`).
         * @enum {string}
         */
        KnownItemBatchItemState: "uploading" | "preparing_photos" | "analyzing" | "ready_for_review" | "saved" | "failed";
        /** @description Why a batch item stopped. `retryable` says whether submitting it again may help as it is. */
        ItemBatchItemProblem: {
            /**
             * @description Stable snake_case, for example `photo_failed`, `photos_not_ready`, `no_photos`,
             *     `ai_budget_exceeded`, `quota_exceeded`, or an analysis failure's code.
             */
            code: string;
            /** @description Safe to show to the user. */
            message: string;
            retryable: boolean;
        };
        /**
         * @description The seller's interaction as the app measured it: time a screen of the flow was in front of
         *     them with nothing to wait for (`activeMs`), the time spent waiting on Listora meanwhile
         *     (`waitingMs`), and taps.
         */
        InteractionTotals: {
            /** Format: int64 */
            activeMs: number;
            /** Format: int64 */
            waitingMs: number;
            /** Format: int32 */
            taps: number;
        };
        /** @description How many of the item's photos the server has, and how many are processed. */
        ItemBatchPhotoProgress: {
            /** Format: int32 */
            total: number;
            /** Format: int32 */
            ready: number;
        };
        ItemBatchItem: {
            /**
             * Format: int32
             * @description The item's place in the haul, 0 first.
             */
            position: number;
            item: components["schemas"]["ItemSummary"];
            state: components["schemas"]["ItemBatchItemState"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            photos: components["schemas"]["ItemBatchPhotoProgress"];
            /** @description Present exactly when `state` is `failed`. */
            problem?: components["schemas"]["ItemBatchItemProblem"];
            /** @description This item's share of the batch's interaction, once the app reported it. */
            interaction?: components["schemas"]["InteractionTotals"];
        };
        /** @description How many of the batch's items are in each state. */
        ItemBatchProgress: {
            /** Format: int32 */
            total: number;
            /** Format: int32 */
            uploading: number;
            /** Format: int32 */
            preparingPhotos: number;
            /** Format: int32 */
            analyzing: number;
            /** Format: int32 */
            readyForReview: number;
            /** Format: int32 */
            saved: number;
            /** Format: int32 */
            failed: number;
        };
        /** @description The items of one haul, photographed in one session, in haul order. */
        ItemBatch: {
            id: components["schemas"]["Id"];
            items: components["schemas"]["ItemBatchItem"][];
            progress: components["schemas"]["ItemBatchProgress"];
            /** @description The batch's interaction from its first photo, once the app reported it. */
            interaction?: components["schemas"]["InteractionTotals"];
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        ItemBatchItemCreate: {
            /**
             * Format: int32
             * @description The item's place in the haul, 0 first.
             */
            position: number;
            /**
             * @description Whose the new item is, as for `createItem`: a client's item takes the client's next
             *     code, so a bag's items get consecutive codes in the order they are added. Left out, the
             *     item is `unsorted`. Ignored for a position the batch already has.
             */
            owner?: components["schemas"]["ItemOwnerChoice"];
        };
        ItemBatchItemSubmit: {
            /**
             * Format: int32
             * @description How many photos the app attached; the item must have exactly these many.
             */
            photoCount: number;
        };
        ItemBatchItemInteraction: {
            itemId: components["schemas"]["Id"];
            interaction: components["schemas"]["InteractionTotals"];
        };
        ItemBatchInteractionReplace: {
            batch: components["schemas"]["InteractionTotals"];
            items: components["schemas"]["ItemBatchItemInteraction"][];
        };
        /**
         * @description Items bought together for one price, such as 30 items from the bins for $50
         *     (docs/features/hauls.md). Each item in the haul costs its share of `total`: the total
         *     split over `itemCount`, with the leftover cents on the items that joined first, so a full
         *     haul's items add back up to the total. The server keeps each item's `details.cost` equal to
         *     its share, and a `replaceItem` that changes it is refused while the item is in a haul.
         */
        Haul: {
            id: components["schemas"]["Id"];
            /** @description What the whole haul cost. */
            total: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description How many items the haul had. Never fewer than `itemsAdded`: an item joining a haul
             *     whose count is reached adds one to it.
             */
            itemCount: number;
            /**
             * Format: int32
             * @description The items in Listora that are part of the haul.
             */
            itemsAdded: number;
            /**
             * @description `total` over `itemCount`, to the nearest cent, to show ("$1.67 each"). Each item's own
             *     cost is its share, which is this or within a cent of it.
             */
            eachCost: components["schemas"]["Money"];
            /**
             * Format: date
             * @description When it was bought; every item in the haul takes it.
             */
            purchaseDate?: string;
            /** @description Where it was bought; every item in the haul takes it. */
            purchaseSource?: string;
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        HaulPage: {
            /** @description Newest first. */
            data: components["schemas"]["Haul"][];
            /** @description Present when there are more results. */
            nextCursor?: string;
        };
        HaulCreate: {
            total: components["schemas"]["Money"];
            /** Format: int32 */
            itemCount: number;
            /** Format: date */
            purchaseDate?: string;
            purchaseSource?: string;
            /**
             * @description Items that join the haul at once, in this order (a batch's items, in haul order). An
             *     item in another haul moves to this one.
             */
            itemIds?: components["schemas"]["Id"][];
        };
        /**
         * @description Full replacement of the haul's total, count, date, and place: a property left out is
         *     cleared. Every item in the haul gets its new share.
         */
        HaulReplace: {
            total: components["schemas"]["Money"];
            /** Format: int32 */
            itemCount: number;
            /** Format: date */
            purchaseDate?: string;
            purchaseSource?: string;
        };
        HaulItemsAdd: {
            /**
             * @description Items that join the haul, in this order, after the items already in it. An item in
             *     another haul moves to this one; an item already in this one stays where it is.
             */
            itemIds: components["schemas"]["Id"][];
        };
        /**
         * @description A model's guess, not market data. `label` is always
         *     "AI estimate - not based on sold listings"; clients show it next to the numbers.
         */
        AiPriceEstimate: {
            label: string;
            low: components["schemas"]["Money"];
            mid: components["schemas"]["Money"];
            high: components["schemas"]["Money"];
            confidence: components["schemas"]["Confidence"];
        };
        /**
         * @description A `KnownSoldDataSource`, or a source of real sold data added after this client was
         *     built. Clients show the comparables' `label` for an unknown source.
         */
        SoldDataSource: components["schemas"]["KnownSoldDataSource"];
        /**
         * @description Sources of real sold data. `ai_estimate` and `cost_floor` are deliberately not in this
         *     list: the words "comps" and "sold" are only ever shown next to real sold data.
         * @enum {string}
         */
        KnownSoldDataSource: "depop_inspiration" | "ebay_mi" | "own_history";
        /** @description Real sold data. Absent from a suggestion when none is available. */
        SoldComparables: {
            source: components["schemas"]["SoldDataSource"];
            /** @description Set when the data may be shown only in that marketplace's listing context. */
            marketplace?: components["schemas"]["Marketplace"];
            /** @description For example "Sold on Depop (last 90 days)". */
            label: string;
            /** Format: int32 */
            sampleSize: number;
            low: components["schemas"]["Money"];
            median: components["schemas"]["Money"];
            high: components["schemas"]["Money"];
            fetchedAt: components["schemas"]["Timestamp"];
        };
        /** @enum {string} */
        PriceTierName: "quick_sale" | "recommended" | "higher_profit";
        /**
         * @description A `KnownPriceBasis`, or a basis added after this client was built. Clients show the
         *     tier's `label` for an unknown basis and never present it as sold data.
         */
        PriceBasis: components["schemas"]["KnownPriceBasis"];
        /**
         * @description What a suggested price is derived from.
         * @enum {string}
         */
        KnownPriceBasis: "sold_data" | "ai_estimate" | "cost_floor";
        PriceTier: {
            tier: components["schemas"]["PriceTierName"];
            price: components["schemas"]["Money"];
            basis: components["schemas"]["PriceBasis"];
            /** @description For example "Recommended (AI estimate)". */
            label: string;
        };
        FloorBreakdown: {
            cost: components["schemas"]["Money"];
            estimatedFees: components["schemas"]["Money"];
            shipping: components["schemas"]["Money"];
            minimumProfit: components["schemas"]["Money"];
        };
        /** @description "Don't sell below": cost + estimated marketplace fees + shipping + the user's minimum profit. */
        MarketplaceFloor: {
            marketplace: components["schemas"]["Marketplace"];
            floorPrice: components["schemas"]["Money"];
            breakdown: components["schemas"]["FloorBreakdown"];
            /** @description The versioned fee table the estimated fees come from. */
            feeTableVersion: string;
            feeSource?: components["schemas"]["FeeEstimateSource"];
        };
        /**
         * @description A `KnownFeeEstimateSource`, or a source added after this client was built. Every
         *     source is an estimate.
         */
        FeeEstimateSource: components["schemas"]["KnownFeeEstimateSource"];
        /**
         * @description `fee_table` is the marketplace's published fee schedule. `actual_fees` is that schedule
         *     scaled to the fees the marketplace actually charged on the account's recent sales.
         * @enum {string}
         */
        KnownFeeEstimateSource: "fee_table" | "actual_fees";
        /** @description A page the user opens in their own browser. Listora does not fetch or scrape it. */
        ResearchLink: {
            label: string;
            /** Format: uri */
            url: string;
        };
        PricingSuggestion: {
            itemId: components["schemas"]["Id"];
            /** @description Absent or empty when there is no real sold data for this item. */
            soldComparables?: components["schemas"]["SoldComparables"][];
            /**
             * @description "No sold data available for this item". Present exactly when there are no
             *     `soldComparables`; clients show it in place of sold data.
             */
            noSoldDataMessage?: string;
            aiEstimate?: components["schemas"]["AiPriceEstimate"];
            /**
             * @description Quick sale, recommended, and higher profit, in that order, each labeled with its
             *     basis. Never below the highest of `floors`. Empty when there is no estimate.
             */
            tiers: components["schemas"]["PriceTier"][];
            /** @description One per marketplace the item is or may be listed on. Empty when the item has no cost. */
            floors: components["schemas"]["MarketplaceFloor"][];
            researchLinks: components["schemas"]["ResearchLink"][];
            generatedAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description A `KnownUsageMetric`, or a quota added after this client was built. Clients show an
         *     unknown metric generically or not at all.
         */
        UsageMetric: components["schemas"]["KnownUsageMetric"];
        /**
         * @description Plan quotas in reseller units. `ai_items`: items analyzed (one per fast analysis).
         *     `premium_identifications`: premium analyses ("Identify harder").
         * @enum {string}
         */
        KnownUsageMetric: "ai_items" | "premium_identifications";
        QuotaUsage: {
            metric: components["schemas"]["UsageMetric"];
            /**
             * Format: int32
             * @description Units used in the period.
             */
            used: number;
            /**
             * Format: int32
             * @description The plan's limit for the period. Absent means unlimited.
             */
            limit?: number;
        };
        Usage: {
            /**
             * Format: date
             * @description First day of the period (UTC).
             */
            periodStart: string;
            /**
             * Format: date
             * @description The day after the period's last day (UTC); quotas reset then.
             */
            periodEnd: string;
            /** @description One per `KnownUsageMetric`, in that order. */
            quotas: components["schemas"]["QuotaUsage"][];
        };
        VoiceCorrectionRequest: {
            /**
             * @description The phrases of the seller's spoken correction that the app's own parser could not
             *     map, as text (on-device speech recognition). Never audio.
             */
            transcript: string;
        };
        VoiceCorrection: {
            /** @description The proposed changes in the order they were said; empty when nothing mapped. */
            changes: components["schemas"]["VoiceCorrectionChange"][];
        };
        /**
         * @description One proposed change. `cost` (what the seller paid) and `listPrice` carry `amount`; every
         *     other field carries `value`: a canonical value for category (`<category>/<subcategory>`),
         *     department, sizeSystem, colors, pattern, materials, and condition, otherwise text. A list
         *     detail gets one change per entry: the colors (or materials) of one answer together
         *     replace the item's, and each keyword or flaw is added to the item's.
         */
        VoiceCorrectionChange: {
            field: components["schemas"]["VoiceCorrectionField"];
            value?: string;
            amount?: components["schemas"]["Money"];
        };
        /**
         * @description A `KnownVoiceCorrectionField`, or a field added after this client was built. Clients
         *     ignore a change to a field they do not know.
         */
        VoiceCorrectionField: components["schemas"]["KnownVoiceCorrectionField"];
        /**
         * @description The item detail a change is for, named like `ItemDetails`; `cost` is what the seller paid
         *     and `purchaseSource` where they bought it.
         * @enum {string}
         */
        KnownVoiceCorrectionField: "title" | "brand" | "productName" | "category" | "department" | "sizeLabel" | "sizeSystem" | "colors" | "pattern" | "materials" | "keywords" | "styleNumber" | "condition" | "conditionNotes" | "flaws" | "cost" | "purchaseSource" | "listPrice";
        /**
         * @description A `KnownPrefillFieldKey`, or a field added after this client was built. Clients show a
         *     field they do not know by its `label` and `value`, and never ask it.
         */
        PrefillFieldKey: components["schemas"]["KnownPrefillFieldKey"];
        /**
         * @description `kids_gender` (girls or boys, for a kids' item), `category` and `size` (the
         *     marketplace's own), and the details the form shows as Listora fills them: `condition`,
         *     `brand`, `colors`, `material`.
         * @enum {string}
         */
        KnownPrefillFieldKey: "kids_gender" | "category" | "size" | "condition" | "brand" | "colors" | "material";
        /** @description A `KnownPrefillSource`, or a source added after this client was built. */
        PrefillSource: components["schemas"]["KnownPrefillSource"];
        /**
         * @description Where a value comes from: `listora` (Listora's mapping onto the marketplace's own
         *     category tree and form), `default` (the marketplace's convention for an in-between item,
         *     such as Men for a unisex tee on Depop; the seller can change it), `ai` (the AI picked it
         *     from the ranked list and was sure), or `you` (the seller's tap).
         * @enum {string}
         */
        KnownPrefillSource: "listora" | "default" | "ai" | "you";
        PrefillOption: {
            /** @description What an answer sends (a category's `variant.categoryRef`, a size's label, `girls`). */
            value: string;
            /** @description What tells this option apart from the others on its list (`Men`, `Women`). */
            label: string;
            /** @description A category's names, top level first. */
            path?: string[];
        };
        PrefillField: {
            key: components["schemas"]["PrefillFieldKey"];
            /** @description The field as the form names it ("Category", "Size", "Girls or boys"). */
            label: string;
            value?: components["schemas"]["PrefillOption"];
            /**
             * @description The ranked short list, the value first (the AI's best guess first for a question);
             *     empty when there is nothing to choose between.
             */
            options: components["schemas"]["PrefillOption"][];
            /** @description Every value the form offers, when the list is short enough to show whole (sizes). */
            choices?: components["schemas"]["PrefillOption"][];
            source?: components["schemas"]["PrefillSource"];
            /**
             * @description A question: Listora isn't sure, so the seller taps one of `options` (or another of
             *     `choices`, or of the marketplace's categories) before listing there.
             */
            needsAnswer: boolean;
            /** @description Why the value is what it is, when that is not obvious. */
            note?: string;
        };
        MarketplacePrefill: {
            marketplace: components["schemas"]["Marketplace"];
            /** @description Whether Listora lists there itself (an API connection or a linked session). */
            connected: boolean;
            /** @description Whether every field the form requires has a value, so a listing can go as it is. */
            ready: boolean;
            fields: components["schemas"]["PrefillField"][];
        };
        ItemMarketplacePrefill: {
            /** @description Questions about the item that every marketplace follows (girls or boys). */
            itemFields: components["schemas"]["PrefillField"][];
            marketplaces: components["schemas"]["MarketplacePrefill"][];
            /**
             * @description How many fields still need the seller's tap for the marketplaces Listora lists on
             *     itself (`connected`).
             */
            questions: number;
        };
        /**
         * @description The review's unsaved details the pre-fill is worked out from. Each property replaces the
         *     item's saved value; one left out keeps the saved value, and an empty string means none.
         *     `colors` and `materials` are canonical ids separated by commas.
         */
        PrefillDetails: {
            category?: string;
            department?: string;
            sizeLabel?: string;
            sizeSystem?: string;
            brand?: string;
            condition?: string;
            colors?: string;
            materials?: string;
        };
        /**
         * @description The fields a seller answers.
         * @enum {string}
         */
        PrefillAnswerField: "kids_gender" | "category" | "size";
        PrefillAnswer: {
            marketplace?: components["schemas"]["KnownMarketplace"];
            field: components["schemas"]["PrefillAnswerField"];
            /**
             * @description The chosen option's `value`; left out, it clears the answer. A `category` takes any
             *     category of the marketplace's (`variant.categoryRef`), a `size` one of the category's
             *     sizes, `kids_gender` `girls` or `boys`.
             */
            value?: string;
            details: components["schemas"]["PrefillDetails"];
        };
        /**
         * @description A `KnownListingStatus`, or a status added after this client was built. Clients show
         *     the listing's `statusDisplay` for an unknown status and never treat it as success.
         */
        ListingStatus: components["schemas"]["KnownListingStatus"];
        /**
         * @description Lifecycle of one listing. `active` and `ended` are set only after verification
         *     (see `verification`); `unknown` means an outcome is being checked.
         * @enum {string}
         */
        KnownListingStatus: "draft" | "queued" | "publishing" | "active" | "ending" | "ended" | "sold" | "error" | "unknown" | "needs_user_action";
        /**
         * @description A `KnownListingAction`, or an action added after this client was built. Clients hide
         *     actions they do not know.
         */
        ListingAction: components["schemas"]["KnownListingAction"];
        /** @enum {string} */
        KnownListingAction: "publish" | "revise" | "change_price" | "end" | "relist" | "verify";
        /** @description An action the user can take now, and whether Listora or the user performs it. */
        ListingActionAvailability: {
            action: components["schemas"]["ListingAction"];
            mode: components["schemas"]["IntegrationMode"];
        };
        /** @description A marketplace item specific, for example `{"name": "Sleeve Length", "values": ["Short Sleeve"]}`. */
        ListingAspect: {
            name: string;
            values: string[];
        };
        /** @description The marketplace-specific version of the item. */
        ListingVariant: {
            /** @description Marketplace limits (for example 80 characters on eBay) are checked at publish. */
            title: string;
            description: string;
            price: components["schemas"]["Money"];
            /**
             * @description The marketplace's category: an eBay category id, or a Poshmark, Mercari, or Depop
             *     category by its names (`MarketplaceCategory.ref`).
             */
            categoryRef?: string;
            condition?: components["schemas"]["ItemCondition"];
            aspects?: components["schemas"]["ListingAspect"][];
            hashtags?: string[];
        };
        ListingCreate: {
            marketplace: components["schemas"]["KnownMarketplace"];
            variant: components["schemas"]["ListingVariant"];
        };
        /**
         * @description A marketplace listing URL as the user shared it. Accepted: listing pages on
         *     `ebay.com` (`/itm/<item id>`), `poshmark.com` (`/listing/<title>-<id>`),
         *     `mercari.com` (`/us/item/<id>/`), `depop.com` (`/products/<slug>/`), and `vinted.com`
         *     (`/items/<id>-<title>`), and the marketplaces' share short links (`ebay.us`, `posh.mk`,
         *     `merc.li`, `depop.app.link`).
         *     The server keeps the canonical form (https, no query or fragment) as the listing's
         *     `externalUrl`, and the listing id as `externalListingId`; a short link has no
         *     listing id, because only the marketplace can resolve it and Listora never fetches it.
         */
        SharedListingUrl: string;
        ListingLinkCreate: {
            url: components["schemas"]["SharedListingUrl"];
        };
        SharedListingImport: {
            url: components["schemas"]["SharedListingUrl"];
            /** @description The new item's title, entered or confirmed by the user. */
            title: string;
        };
        SharedListingImportResult: {
            item: components["schemas"]["Item"];
            listing: components["schemas"]["Listing"];
        };
        ListingVariantReplace: {
            variant: components["schemas"]["ListingVariant"];
        };
        ListingPriceChange: {
            price: components["schemas"]["Money"];
        };
        /** @enum {string} */
        ListingEndReason: "sold_elsewhere" | "not_available" | "other";
        ListingEnd: {
            reason: components["schemas"]["ListingEndReason"];
        };
        /**
         * @description One item's listing on one marketplace. `variant` is Listora's version of the listing;
         *     it is absent for a listing the user linked from a share (`linkItemListing`), because
         *     Listora never read that listing's title or price.
         */
        Listing: {
            id: components["schemas"]["Id"];
            itemId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            mode: components["schemas"]["IntegrationMode"];
            status: components["schemas"]["ListingStatus"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            verification?: components["schemas"]["Verification"];
            externalListingId?: string;
            externalSku?: string;
            /** Format: uri */
            externalUrl?: string;
            variant?: components["schemas"]["ListingVariant"];
            latestOperation?: components["schemas"]["Operation"];
            availableActions: components["schemas"]["ListingActionAvailability"][];
            listedAt?: components["schemas"]["Timestamp"];
            endedAt?: components["schemas"]["Timestamp"];
            lastVerifiedAt?: components["schemas"]["Timestamp"];
            /** @description For a live listing, its next and last refresh (listing refresh). */
            refresh?: components["schemas"]["ListingRefresh"];
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        ListingStatusSummary: {
            listingId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            mode: components["schemas"]["IntegrationMode"];
            status: components["schemas"]["ListingStatus"];
            statusDisplay: components["schemas"]["StatusDisplay"];
        };
        ListingList: {
            data: components["schemas"]["Listing"][];
        };
        ListingPage: {
            data: components["schemas"]["Listing"][];
            /** @description Present when there are more results. */
            nextCursor?: string;
        };
        ListingOperationAccepted: {
            listing: components["schemas"]["Listing"];
            operation: components["schemas"]["Operation"];
        };
        MarketplaceCategory: {
            /** @description What `variant.categoryRef` takes for this category. */
            ref: string;
            /** @description The marketplace's own names, top level first. */
            path: string[];
        };
        MarketplaceCategories: {
            suggested?: components["schemas"]["MarketplaceCategory"];
            likely: components["schemas"]["MarketplaceCategory"][];
            choices: components["schemas"]["MarketplaceCategory"][];
        };
        /**
         * @description A `KnownFailedPostFieldKey`, or a field added after this client was built. Clients show a
         *     field they do not know by its `label` and `value`.
         */
        FailedPostFieldKey: components["schemas"]["KnownFailedPostFieldKey"];
        /**
         * @description A field of a shop's listing form. `detail` is one of a form's smaller pickers (Depop's body
         *     fit, length, style), which its `label` names.
         * @enum {string}
         */
        KnownFailedPostFieldKey: "photos" | "title" | "description" | "category" | "size" | "brand" | "condition" | "colors" | "material" | "detail" | "original_price" | "price";
        /** @description A `KnownFailedPostFieldState`, or a state added after this client was built. */
        FailedPostFieldState: components["schemas"]["KnownFailedPostFieldState"];
        /**
         * @description What the failed try's record says of the field: `kept` (the shop's form showed it as
         *     Listora filled it), `refused` (the shop marked it, emptied it, or kept changing it, or
         *     Listora's own check refused it before anything was sent; `reason` says which), `unknown`
         *     (nothing is recorded), or `changed` (the seller changed it since, so the next try sends a
         *     value no try has sent yet). A client shows a state it does not know as `unknown`.
         * @enum {string}
         */
        KnownFailedPostFieldState: "kept" | "refused" | "unknown" | "changed";
        /** @description A `KnownFailedPostEditor`, or an editor added after this client was built. */
        FailedPostEditor: components["schemas"]["KnownFailedPostEditor"];
        /**
         * @description The screen the seller already has that changes the field: `item` (the item's own details,
         *     which every shop's listing of it follows), `listing` (this listing's own title,
         *     description, price, and category for its shop), or `photos` (the item's photos). A client
         *     that has no such screen, or does not know the value, shows the field without a way to
         *     change it.
         * @enum {string}
         */
        KnownFailedPostEditor: "item" | "listing" | "photos";
        /** @description A `KnownFailedPostTryAgain`, or a way added after this client was built. */
        FailedPostTryAgain: components["schemas"]["KnownFailedPostTryAgain"];
        /**
         * @description How trying again sends the listing: `retry` (`retryOperation` with the failed post's `id`),
         *     `publish` (`publishListing`, for a listing Listora's own check refused), or `relist`
         *     (`relistListing`, the same for a put back for sale). A client that does not know the
         *     value offers no try.
         * @enum {string}
         */
        KnownFailedPostTryAgain: "retry" | "publish" | "relist";
        FailedPostPhoto: {
            id: components["schemas"]["Id"];
            /**
             * Format: uri
             * @description The listing image the shop gets.
             */
            url: string;
        };
        FailedPostField: {
            key: components["schemas"]["FailedPostFieldKey"];
            /** @description The field as the shop's form names it ("Category", "Colours"). */
            label: string;
            /**
             * @description What the next try puts in the field, as the form shows it ("Women > Jeans", "$24.00");
             *     absent when Listora fills nothing there.
             */
            value?: string;
            /** @description The photos in posting order, the cover first; only on the `photos` field. */
            photos?: components["schemas"]["FailedPostPhoto"][];
            state: components["schemas"]["FailedPostFieldState"];
            /** @description Why it was refused, in one plain sentence; only with `refused`. */
            reason?: string;
            /**
             * @description Absent when the field cannot be changed now: the next try reads the shop first and
             *     sends the listing as it was (`FailedPost.note` says so).
             */
            editor?: components["schemas"]["FailedPostEditor"];
            /**
             * @description Said before the seller changes a field that is the item's own while the item has a
             *     listing on another shop: what the change means there.
             */
            alsoChanges?: string;
        };
        /** @description The item a listing that did not go through is of. */
        FailedPostItem: {
            id: components["schemas"]["Id"];
            /** @description The code the seller knows the item by. */
            sku: components["schemas"]["Sku"];
            title?: string;
            /**
             * Format: uri
             * @description The item's cover photo, small; absent until a photo is processed.
             */
            thumbnailUrl?: string;
        };
        /**
         * @description A listing whose newest change, a listing or a put back for sale, failed. `id` is that
         *     change's operation id; a later try that fails again keeps the id and moves `failedAt`, so
         *     `id` with `failedAt` tells one failure from the next.
         */
        FailedPost: {
            id: components["schemas"]["Id"];
            listingId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            /** @description The shop's own name ("Depop"). */
            shopName: string;
            item: components["schemas"]["FailedPostItem"];
            failedAt: components["schemas"]["Timestamp"];
            /** @description What happened, in a few words ("Couldn't list it on Depop"). */
            title: string;
            /** @description The failure's sentence, the one the listing's row shows. */
            message: string;
            /** @description Present when the fields cannot be changed now, saying why and what trying again does. */
            note?: string;
            /**
             * @description Whether a change the seller saves now is what the next try sends. False when an
             *     earlier try may have reached the shop: the next try then reads the shop first and
             *     sends the listing as it was.
             */
            canChange: boolean;
            /** @description Absent when it cannot be tried again (its shop is read only). */
            tryAgain?: components["schemas"]["FailedPostTryAgain"];
            fields: components["schemas"]["FailedPostField"][];
        };
        FailedPostPage: {
            data: components["schemas"]["FailedPost"][];
            /** @description Present when there are more results. */
            nextCursor?: string;
        };
        /**
         * @description A `KnownOperationKind`, or a kind added after this client was built. Clients describe
         *     an unknown kind generically using the operation's `statusDisplay`.
         */
        OperationKind: components["schemas"]["KnownOperationKind"];
        /**
         * @description `refresh`: Listora refreshed a live listing on its schedule (listing refresh), through the
         *     marketplace's own mechanism; never a delete and repost.
         * @enum {string}
         */
        KnownOperationKind: "create" | "revise" | "price" | "end" | "relist" | "mark_sold" | "verify" | "refresh";
        /**
         * @description A `KnownOperationStatus`, or a status added after this client was built. Clients show
         *     the operation's `statusDisplay` for an unknown status and never treat it as success.
         */
        OperationStatus: components["schemas"]["KnownOperationStatus"];
        /**
         * @description `succeeded` only after an API read-back confirms the desired state or the user
         *     confirms an assisted task. `verifying`: the outcome is unknown (for example a timeout
         *     after sending) and is being checked by read-back; the request is never re-sent
         *     blindly. `retrying`: a transient failure, retried with backoff.
         * @enum {string}
         */
        KnownOperationStatus: "queued" | "running" | "retrying" | "verifying" | "succeeded" | "failed" | "needs_user_action" | "canceled";
        /**
         * @description A `KnownOperationOriginType`, or an origin added after this client was built. Clients
         *     show an unknown origin generically.
         */
        OperationOriginType: components["schemas"]["KnownOperationOriginType"];
        /**
         * @description `auto_refresh`: queued by the listing refresh schedule, never by a tap.
         * @enum {string}
         */
        KnownOperationOriginType: "user" | "auto_delist" | "reprice_rule" | "auto_refresh";
        OperationOrigin: {
            type: components["schemas"]["OperationOriginType"];
            /** @description Set for `auto_delist`. */
            saleId?: components["schemas"]["Id"];
            /** @description Set for `reprice_rule`. */
            repriceRuleId?: components["schemas"]["Id"];
        };
        OperationError: {
            /** @description Listora's normalized error code, for example `marketplace_validation`. */
            code: string;
            /** @description User-readable reason. */
            message: string;
            /** @description What the user can do about it. */
            fixHint?: string;
            retryable: boolean;
            /** @description The marketplace's own error code, for support. */
            marketplaceErrorCode?: string;
        };
        Operation: {
            id: components["schemas"]["Id"];
            listingId: components["schemas"]["Id"];
            itemId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            kind: components["schemas"]["OperationKind"];
            status: components["schemas"]["OperationStatus"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            /**
             * Format: int32
             * @description Attempts made so far (shown as "retry 2 of 6").
             */
            attempt: number;
            /** Format: int32 */
            maxAttempts: number;
            nextAttemptAt?: components["schemas"]["Timestamp"];
            origin: components["schemas"]["OperationOrigin"];
            error?: components["schemas"]["OperationError"];
            verification?: components["schemas"]["Verification"];
            /** @description The assisted task this operation waits for. */
            userTaskId?: components["schemas"]["Id"];
            retryOfOperationId?: components["schemas"]["Id"];
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
            completedAt?: components["schemas"]["Timestamp"];
        };
        OperationPage: {
            data: components["schemas"]["Operation"][];
            /** @description Present when there are more results. */
            nextCursor?: string;
        };
        /** @description One state transition. Append-only. */
        OperationEvent: {
            id: components["schemas"]["Id"];
            operationId: components["schemas"]["Id"];
            /** Format: int64 */
            sequence: number;
            /** @description Absent for the first event. */
            fromStatus?: components["schemas"]["OperationStatus"];
            toStatus: components["schemas"]["OperationStatus"];
            /** Format: int32 */
            attempt: number;
            /** @description User-readable summary, for example "eBay confirmed the new price". */
            message?: string;
            error?: components["schemas"]["OperationError"];
            /** @description Redacted request/response excerpt for support views. Never contains tokens. */
            detail?: {
                [key: string]: unknown;
            };
            occurredAt: components["schemas"]["Timestamp"];
        };
        OperationEventPage: {
            data: components["schemas"]["OperationEvent"][];
            /** @description Present when there are more results. */
            nextCursor?: string;
        };
        /**
         * @description A `KnownConnectionStatus`, or a status added after this client was built. Clients
         *     show the connection's `statusDisplay` for an unknown status.
         */
        ConnectionStatus: components["schemas"]["KnownConnectionStatus"];
        /**
         * @description State of the API connection. Assisted marketplaces (`mode: assisted`) have no account
         *     connection and report `not_connected`; their `statusDisplay` says so.
         * @enum {string}
         */
        KnownConnectionStatus: "not_connected" | "connected" | "degraded" | "reauth_required" | "revoked";
        /**
         * @description A `KnownCapabilityMode`, or a mode added after this client was built. Clients treat
         *     an unknown mode like `none` (the capability is not offered).
         */
        CapabilityMode: components["schemas"]["KnownCapabilityMode"];
        /**
         * @description `api`: through the marketplace's API. `automation`: by Listora's browser runner or the
         *     seller's iPhone, in the seller's session. `assisted`: by the user. `bulk_file`: by a file the seller uploads.
         *     `none`: not offered.
         * @enum {string}
         */
        KnownCapabilityMode: "api" | "automation" | "assisted" | "bulk_file" | "none";
        /**
         * @description A `KnownMarkSoldMode`, or a mode added after this client was built. Clients treat an
         *     unknown mode like `none`.
         */
        MarkSoldMode: components["schemas"]["KnownMarkSoldMode"];
        /** @enum {string} */
        KnownMarkSoldMode: "api" | "automation" | "assisted" | "bulk_file" | "none" | "not_needed";
        /**
         * @description A `KnownConnectMethod`, or a method added after this client was built. Clients treat
         *     an unknown method like `none` (no connect button).
         */
        ConnectMethod: components["schemas"]["KnownConnectMethod"];
        /**
         * @description `oauth`: the seller authorizes Listora on the marketplace. `session`: the seller logs into
         *     the marketplace in the app, and Listora keeps the session's cookies (never the password)
         *     for its browser runner. `none`: nothing to connect.
         * @enum {string}
         */
        KnownConnectMethod: "oauth" | "session" | "none";
        /**
         * @description A `KnownVerifyReadMode`, or a mode added after this client was built. Clients offer no
         *     "check again" action for an unknown mode.
         */
        VerifyReadMode: components["schemas"]["KnownVerifyReadMode"];
        /**
         * @description How success is established: a read-back through the API, a read-back through the
         *     automated browser session, or the user's confirmation.
         * @enum {string}
         */
        KnownVerifyReadMode: "api" | "automation" | "user_confirm";
        /**
         * @description A `KnownImportListingsMode`, or a mode added after this client was built. Clients
         *     treat an unknown mode like `none`.
         */
        ImportListingsMode: components["schemas"]["KnownImportListingsMode"];
        /** @enum {string} */
        KnownImportListingsMode: "api" | "share_sheet" | "bulk_file" | "none";
        /**
         * @description A `KnownImageTransportMode`, or a mode added after this client was built. Clients
         *     treat an unknown mode like `user_saves_photos`.
         */
        ImageTransportMode: components["schemas"]["KnownImageTransportMode"];
        /** @enum {string} */
        KnownImageTransportMode: "url_fetch" | "upload" | "user_saves_photos";
        /**
         * @description What Listora can do on this marketplace for this account. Clients branch on these
         *     flags, never on the marketplace name; they can change when access is granted.
         */
        MarketplaceCapabilities: {
            connect: components["schemas"]["ConnectMethod"];
            create: components["schemas"]["CapabilityMode"];
            updatePrice: components["schemas"]["CapabilityMode"];
            updateDetails: components["schemas"]["CapabilityMode"];
            delist: components["schemas"]["CapabilityMode"];
            relist: components["schemas"]["CapabilityMode"];
            markSold: components["schemas"]["MarkSoldMode"];
            verifyRead: components["schemas"]["VerifyReadMode"];
            importListings: components["schemas"]["ImportListingsMode"];
            saleDetection: components["schemas"]["SaleDetectionSource"][];
            imageTransport: components["schemas"]["ImageTransportMode"];
        };
        ConnectionIssue: {
            code: string;
            message: string;
            occurredAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description A `KnownConnectionAction`, or an action added after this client was built. Clients hide
         *     actions they do not know.
         */
        ConnectionAction: components["schemas"]["KnownConnectionAction"];
        /**
         * @description `connect`: start `startConnectionAuthorization` for a marketplace not connected yet.
         *     `reconnect`: the same, for a connection that needs the seller's consent again (its grant
         *     was revoked, expires within 30 days, or fails); it renews the existing connection.
         *     `check`: `requestConnectionCheck` (Retry check), for a connection with a problem
         *     Listora may have cleared since, or an automation connection whose sign-in is not
         *     confirmed.
         * @enum {string}
         */
        KnownConnectionAction: "connect" | "reconnect" | "check";
        Connection: {
            marketplace: components["schemas"]["Marketplace"];
            mode: components["schemas"]["IntegrationMode"];
            status: components["schemas"]["ConnectionStatus"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            capabilities: components["schemas"]["MarketplaceCapabilities"];
            /** @description What the user can do about the connection now; empty when nothing. */
            availableActions: components["schemas"]["ConnectionAction"][];
            /** @description The seller's name on the marketplace. */
            displayName?: string;
            connectedAt?: components["schemas"]["Timestamp"];
            /** @description When the user must reconnect (Depop grants last one year; eBay refresh tokens about 18 months). */
            grantExpiresAt?: components["schemas"]["Timestamp"];
            /** @description When the marketplace last accepted Listora's access (the last successful check). */
            lastOkAt?: components["schemas"]["Timestamp"];
            /** @description When Listora last checked the connection, whatever it found. */
            lastCheckedAt?: components["schemas"]["Timestamp"];
            lastIssue?: components["schemas"]["ConnectionIssue"];
            execution?: components["schemas"]["ConnectionExecution"];
            saleChecks?: components["schemas"]["ConnectionSaleChecks"];
            /**
             * @description Listora only reads this account and never changes anything on it
             *     (docs/features/read-only.md): every change to its listings is refused with
             *     `409 connection_read_only`, and the delists after a sale skip it. False when the
             *     marketplace has no connection; a server older than the setting leaves it out, which
             *     means false.
             */
            readOnly?: boolean;
        };
        ConnectionReadOnlyChange: {
            readOnly: boolean;
        };
        ConnectionList: {
            data: components["schemas"]["Connection"][];
        };
        /** @enum {string} */
        ConnectionAuthorizationStatus: "pending" | "completed" | "failed" | "expired";
        ConnectionAuthorization: {
            id: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            status: components["schemas"]["ConnectionAuthorizationStatus"];
            /**
             * Format: uri
             * @description The marketplace's own consent page. Only in the `startConnectionAuthorization`
             *     response (and its replays): it carries the attempt's single-use `state`, which
             *     Listora keeps only as a hash.
             */
            authorizationUrl?: string;
            /** @description The URL scheme `ASWebAuthenticationSession` waits for (`listora`). */
            callbackUrlScheme: string;
            expiresAt: components["schemas"]["Timestamp"];
            /** @description Present when `status` is `failed`. */
            failure?: components["schemas"]["ApiError"];
            /** @description Present when `status` is `completed`. */
            connection?: components["schemas"]["Connection"];
            createdAt: components["schemas"]["Timestamp"];
            completedAt?: components["schemas"]["Timestamp"];
        };
        /**
         * @description A `KnownConnectionAttentionReason`, or a reason added after this client was built.
         *     Clients show the entry's `statusDisplay` for an unknown reason.
         */
        ConnectionAttentionReason: components["schemas"]["KnownConnectionAttentionReason"];
        /**
         * @description `reconnect`: the marketplace no longer accepts Listora's access (`reauth_required`).
         *     `access_removed`: the access was revoked (`revoked`). `connection_problem`: Listora
         *     cannot reach the marketplace now and keeps checking (`degraded`). `expiring`: the grant
         *     ends within 30 days. `not_confirmed`: Listora could not confirm that the marketplace
         *     accepts the sign-in linked for automation (its check failed or did not finish); the
         *     `check` action checks it again.
         * @enum {string}
         */
        KnownConnectionAttentionReason: "reconnect" | "access_removed" | "connection_problem" | "expiring" | "not_confirmed";
        /** @description One connection that needs the seller's attention. */
        ConnectionAttention: {
            marketplace: components["schemas"]["Marketplace"];
            reason: components["schemas"]["ConnectionAttentionReason"];
            /** @description The connection's own status, as in `Connection.statusDisplay`. */
            statusDisplay: components["schemas"]["StatusDisplay"];
        };
        /**
         * @description A `KnownSaleForwardingStatus`, or a status added after this client was built. Clients
         *     show the `statusDisplay`.
         */
        SaleForwardingStatus: components["schemas"]["KnownSaleForwardingStatus"];
        /**
         * @description - `needs_domain`: forwarding marketplace sale emails to Listora needs Listora's inbound
         *       email domain, which this deployment does not have yet.
         *     - `not_set_up`, `confirming`, `working`: as `KnownSaleEmailStatus` (`getSaleEmails`, which
         *       has the address and the setup steps).
         * @enum {string}
         */
        KnownSaleForwardingStatus: "needs_domain" | "not_set_up" | "confirming" | "working";
        /** @description Forwarding marketplace sale emails to Listora, which detects sales sooner. */
        SaleForwarding: {
            status: components["schemas"]["SaleForwardingStatus"];
            statusDisplay: components["schemas"]["StatusDisplay"];
        };
        ConnectionHealthSummary: {
            /** @description True while any connection is in `attention`; the app shows `banner` then. */
            needsAttention: boolean;
            /** @description Present exactly when `needsAttention`. */
            banner?: components["schemas"]["StatusDisplay"];
            /** @description The connections that need attention, those only the seller can fix first. */
            attention: components["schemas"]["ConnectionAttention"][];
            /** @description Every marketplace and its connection, as `listConnections` returns them. */
            connections: components["schemas"]["Connection"][];
            saleForwarding: components["schemas"]["SaleForwarding"];
            /** @description The latest check of any connection; absent before the first. */
            lastCheckedAt?: components["schemas"]["Timestamp"];
        };
        /**
         * @description A `KnownMarketplaceSessionStatus`, or a status added after this client was built.
         *     Clients show `statusDisplay` for an unknown status and offer to link again.
         */
        MarketplaceSessionStatus: components["schemas"]["KnownMarketplaceSessionStatus"];
        /**
         * @description `not_linked`: no session. `checking`: a session was just linked (or checked again) and
         *     Listora is checking it where the marketplace runs (the browser runner, for at most 15
         *     minutes, or the seller's iPhone, the next time Listora runs there). `linked`: the check passed,
         *     and Listora automates the marketplace in that session. `needs_relink`: the marketplace
         *     rejected the session, or showed a check automation must not pass; the user signs in
         *     again. `check_failed`: Listora could not confirm the session works: its check failed or
         *     did not finish in time (see `issue`). `requestConnectionCheck` checks the same session
         *     again; linking again checks a new one. `api_connected`: the marketplace is connected
         *     through its API, so there is nothing to sign in to. The marketplace's `Connection` shows
         *     the same status in the same words.
         * @enum {string}
         */
        KnownMarketplaceSessionStatus: "not_linked" | "checking" | "linked" | "needs_relink" | "check_failed" | "api_connected";
        /** @description Where the app signs the user in, and which of that site's cookies it hands over. */
        MarketplaceSessionLogin: {
            /**
             * Format: uri
             * @description The marketplace's own sign-in page.
             */
            url: string;
            /**
             * @description The marketplace's own domains (`poshmark.com`). The app sends only cookies whose
             *     domain is one of these or a subdomain of one; the server refuses any other.
             */
            cookieDomains: string[];
            /**
             * @description The marketplace may sign the user in with a link it emails them (Depop). Tapped in
             *     the email, that link opens the phone's default browser, not the app, so the app asks
             *     for the link to be copied (or shared to the app) and opens it in its sign-in page,
             *     but only a link on `url`'s scheme or https and on one of `cookieDomains`. Absent
             *     means `false`.
             */
            emailsSignInLinks?: boolean;
        };
        /**
         * @description A marketplace linked by signing in (`connect: session`). It is shown as linked only
         *     after the session check (on the browser runner or the seller's iPhone) confirmed the
         *     marketplace accepts the session.
         */
        MarketplaceSession: {
            marketplace: components["schemas"]["Marketplace"];
            status: components["schemas"]["MarketplaceSessionStatus"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            login: components["schemas"]["MarketplaceSessionLogin"];
            /** @description The seller's name on the marketplace, when the app or the check knows it. */
            displayName?: string;
            /** @description When the current session was linked. */
            linkedAt?: components["schemas"]["Timestamp"];
            /** @description When the current session's check finished. */
            checkedAt?: components["schemas"]["Timestamp"];
            /** @description Why the session needs relinking, or why its check failed. */
            issue?: components["schemas"]["ConnectionIssue"];
            /** @description Where its automated steps run; present once it is linked. */
            execution?: components["schemas"]["ConnectionExecution"];
            /**
             * @description Listora only reads this account and never changes anything on it (the connection's
             *     `readOnly`, set with `setConnectionReadOnly`). False when nothing is linked; a server
             *     older than the setting leaves it out, which means false.
             */
            readOnly?: boolean;
        };
        MarketplaceSessionList: {
            data: components["schemas"]["MarketplaceSession"][];
        };
        /**
         * @description One cookie as the app's web view holds it (`HTTPCookie`), in the browser runner's
         *     terms. A name plus value of at most 4096 bytes, as browsers allow.
         */
        SessionCookie: {
            name: string;
            value: string;
            /** @description A host (`www.poshmark.com`) or a domain cookie (`.poshmark.com`). */
            domain: string;
            path: string;
            /**
             * Format: int64
             * @description Unix time in whole seconds; `-1` for a cookie that lasts as long as the browser session.
             */
            expires: number;
            httpOnly: boolean;
            secure: boolean;
            /**
             * @description `lax` when the site set none.
             * @enum {string}
             */
            sameSite: "strict" | "lax" | "none";
        };
        MarketplaceSessionLink: {
            /** @description The marketplace's cookies after the user signed in, and no other site's. */
            cookies: components["schemas"]["SessionCookie"][];
            /** @description The seller's name on the marketplace, when the app knows it. */
            displayName?: string;
            /**
             * @description The registered device that linked it (`registerDevice`), which then runs the
             *     marketplace's automated steps when they run on the phone.
             */
            installationId?: components["schemas"]["Id"];
        };
        /** @description A `KnownExecutionLocation`, or a location added after this client was built. */
        ExecutionLocation: components["schemas"]["KnownExecutionLocation"];
        /**
         * @description Where a connection's automated steps run: `cloud`, Listora's browser runner; `phone`, the
         *     iPhone that linked the marketplace, in the seller's own session on their own network.
         * @enum {string}
         */
        KnownExecutionLocation: "cloud" | "phone";
        /**
         * @description Where the connection's automated steps run, and what waits for the phone. Present for a
         *     marketplace that is automated in a linked session.
         */
        ConnectionExecution: {
            location: components["schemas"]["ExecutionLocation"];
            /**
             * @description What to show: `Runs on your iPhone` or `Runs in Listora's cloud`, or why the phone
             *     can't run it yet (`Link it on your iPhone to run it there`).
             */
            label: string;
            /** @description The phone that runs it, when it runs on one (compare with your own). */
            deviceInstallationId?: components["schemas"]["Id"];
            deviceName?: string;
            /**
             * Format: int32
             * @description Changes and checks waiting for that phone to run them.
             */
            waiting?: number;
            /** @description Since when the oldest of them waits. */
            waitingSince?: components["schemas"]["Timestamp"];
            /**
             * @description Whether the connection may run in Listora's cloud. False for a marketplace that
             *     refuses Listora's cloud servers: the app does not offer the cloud, and
             *     `setConnectionExecution` refuses a move there.
             */
            cloudAllowed: boolean;
            /**
             * @description Why it can't run in the cloud, in one line, when `cloudAllowed` is false ("Depop
             *     blocks cloud servers, so Listora runs it from your phone").
             */
            cloudBlockedReason?: string;
        };
        ConnectionExecutionChange: {
            location: components["schemas"]["KnownExecutionLocation"];
        };
        /** @enum {string} */
        DevicePlatform: "ios";
        /**
         * @description The APNs environment the device token belongs to.
         * @enum {string}
         */
        PushEnvironment: "sandbox" | "production";
        DeviceRegistration: {
            /** @description The device's name, as the seller sees it ("Tonio's iPhone"). */
            name: string;
            platform: components["schemas"]["DevicePlatform"];
            appVersion?: string;
            /**
             * Format: int32
             * @description The version of phone calls the app's runtime speaks.
             */
            runtimeVersion?: number;
            /** @description The APNs device token, hex; absent when the app has none. */
            pushToken?: string;
            pushEnvironment?: components["schemas"]["PushEnvironment"];
        };
        Device: {
            installationId: components["schemas"]["Id"];
            name: string;
            platform: components["schemas"]["DevicePlatform"];
            /** @description Whether Listora can send this device push notifications. */
            pushEnabled: boolean;
            lastSeenAt: components["schemas"]["Timestamp"];
        };
        /** @description A `KnownPhoneWorkPurpose`, or one added after this client was built. */
        PhoneWorkPurpose: components["schemas"]["KnownPhoneWorkPurpose"];
        /**
         * @description `operation`: one step of a listing change (a publish, a price change, a delist, a relist,
         *     or its read-back). `session_check`: the check that a linked sign-in works. `sale_check`:
         *     a look at the seller's sold orders. `sale_history`: a read-only read of the seller's sold
         *     history, which changes nothing. `listing_import`: a read-only read of a page of the seller's
         *     listings for sale, for an import. `label_read`: a read-only read of the shipping labels of
         *     orders that still need a package, for Pack check. `offer_check`: a read-only read of the
         *     offers on the seller's listings. `offer_response`: the seller's confirmed answer to an
         *     offer, and the read of the offer that confirms it. `listing_check`: a read-only read of the
         *     own pages of a few listings that an import's read of the seller's listings for sale no
         *     longer showed, to record whether each sold, ended, or is still for sale. `listing_photos`:
         *     a read-only read of the own pages of a few listings whose items lack the photos the
         *     marketplace's list of listings did not show.
         * @enum {string}
         */
        KnownPhoneWorkPurpose: "operation" | "session_check" | "sale_check" | "sale_history" | "listing_import" | "label_read" | "offer_check" | "offer_response" | "listing_check" | "listing_photos";
        PhoneRunClaim: {
            installationId: components["schemas"]["Id"];
            /** Format: int32 */
            runtimeVersion: number;
            /**
             * @description The runs the app is still running, one per marketplace it runs side by side. Every
             *     other run the device holds stopped, and is recovered. Absent or empty: it runs none.
             */
            running?: components["schemas"]["Id"][];
            /**
             * @description The seller has the app open. Changes of this phone's that wait out a backoff run now
             *     (each once its last step is a few seconds behind, as Try now runs it), except a wait the
             *     marketplace or Listora's pacing asked for, and a claim that finds nothing says to look
             *     again within seconds.
             */
            appOpen?: boolean;
        };
        PhoneWorkWaitResult: {
            /**
             * @description `true` when work for this phone may be claimable now (claim it), `false` when the wait
             *     ran out with none (wait again, or claim as usual).
             */
            ready: boolean;
        };
        /**
         * @description One script call for the phone runtime: its `input` goes to `listoraPhone.run` unchanged,
         *     and its result comes back as `answerPhoneCall`'s `answer`. Its shape is the runtime's
         *     (`PhoneCallInput` in packages/automation/src/phone/runtime.ts), versioned by
         *     `runtimeVersion`.
         */
        PhoneCall: {
            /** Format: int32 */
            index: number;
            input: {
                [key: string]: unknown;
            };
        };
        /**
         * @description The phone's run of one piece of work. While it has a `call`, the phone runs it and
         *     answers; without one, the run is over and the phone claims the next.
         */
        PhoneRun: {
            id: components["schemas"]["Id"];
            purpose: components["schemas"]["PhoneWorkPurpose"];
            marketplace: components["schemas"]["Marketplace"];
            operationId?: components["schemas"]["Id"];
            call?: components["schemas"]["PhoneCall"];
        };
        /** @description The run to continue, absent when there is nothing (more) to run. */
        PhoneRunResult: {
            run?: components["schemas"]["PhoneRun"];
            /**
             * Format: int32
             * @description Present on a claim that found nothing to run: how long the app waits, while it is open,
             *     before it claims again. Sooner when work for this phone is due then (a check tried
             *     again after a failed attempt), so work never waits for a push or for the app to reopen.
             */
            nextClaimInSeconds?: number;
        };
        PhoneCallAnswer: {
            installationId: components["schemas"]["Id"];
            /** @description What `listoraPhone.run` returned (`PhoneCallOutput`), unchanged. */
            answer: {
                [key: string]: unknown;
            };
        };
        PhoneRuntime: {
            /**
             * Format: int32
             * @description The version of phone calls the runtime speaks.
             */
            runtimeVersion: number;
            /** @description The runtime's SHA-256, hex. */
            digest: string;
            /** @description The runtime's script; absent when the app already has this digest. */
            source?: string;
        };
        /**
         * @description A `KnownSaleStatus`, or a status added after this client was built. Clients show an
         *     unknown status generically.
         */
        SaleStatus: components["schemas"]["KnownSaleStatus"];
        /**
         * @description `detected`: Listora recorded the sale (from the marketplace, or "Mark sold").
         *     `confirmed`: the seller confirmed it. `shipped`: the seller shipped it. `canceled` and
         *     `returned`: the sale no longer stands; Listora asks whether to relist (`SaleItem.relist`).
         * @enum {string}
         */
        KnownSaleStatus: "detected" | "confirmed" | "shipped" | "canceled" | "returned";
        /**
         * @description The order of `listSales`. Every order ends with the newest sold first, then the newest
         *     recorded, so sales that tie keep one order from page to page.
         *     `sold_newest`: newest sold first (the default). `sold_oldest`: oldest sold first.
         *     `price_high` and `price_low`: by the order's sale price (`Sale.salePrice`). `profit_high`: by
         *     the order's profit (`Sale.profit`); sales without one (fees or a cost not known yet, or the
         *     sale canceled or returned) come last.
         * @enum {string}
         */
        SaleSort: "sold_newest" | "sold_oldest" | "price_high" | "price_low" | "profit_high";
        /**
         * @description A `KnownSaleDetectionSource`, or a source added after this client was built. Clients
         *     show an unknown source generically.
         */
        SaleDetectionSource: components["schemas"]["KnownSaleDetectionSource"];
        /**
         * @description `history`: found in the seller's sales history when the marketplace was connected; it sold
         *     before then, so Listora never asks to ship it.
         * @enum {string}
         */
        KnownSaleDetectionSource: "webhook" | "poll" | "email" | "manual" | "history";
        /**
         * @description The seller's sales that stand, all time: in total, and the seller's own totals on each
         *     marketplace in the fixed `KnownMarketplace` order. Only totals: no ranking or share, so no
         *     marketplace's performance is presented relative to another's (eBay's API License Agreement
         *     restricts that without eBay's consent).
         */
        SalesSummary: {
            total: components["schemas"]["SalesTotals"];
            /**
             * @description Each marketplace with a sale or a connected account, in the fixed `KnownMarketplace`
             *     order (never ranked); a connected one without a sale has zeros.
             */
            marketplaces: components["schemas"]["MarketplaceSales"][];
            /** @description When the earliest of the sales sold. Absent without a sale. */
            firstSoldAt?: components["schemas"]["Timestamp"];
        };
        /** @description A number of sales and what they brought in. */
        SalesTotals: {
            /**
             * Format: int32
             * @description Orders (a bundle is one).
             */
            salesCount: number;
            /** Format: int32 */
            itemsSold: number;
            /** @description The sale prices plus the shipping buyers paid, as the profit dashboard counts it. */
            revenue: components["schemas"]["Money"];
        };
        /** @description The seller's own totals on one marketplace. */
        MarketplaceSales: {
            marketplace: components["schemas"]["Marketplace"];
            /** Format: int32 */
            salesCount: number;
            /** Format: int32 */
            itemsSold: number;
            revenue: components["schemas"]["Money"];
        };
        /**
         * @description `completed`: every other listing is delisted (confirmed by the marketplace's read-back)
         *     or done (the user confirmed). `needs_attention`: a delist failed, waits for the user, or
         *     was canceled. `in_progress`: Listora is still delisting or checking.
         * @enum {string}
         */
        DelistRunStatus: "in_progress" | "completed" | "needs_attention";
        /**
         * @description A `KnownDelistResultState`, or a state added after this client was built. Clients
         *     show the result's `statusDisplay` for an unknown state and never treat it as delisted.
         */
        DelistResultState: components["schemas"]["KnownDelistResultState"];
        /**
         * @description `delisted`: a read-back of the marketplace confirmed it. `user_confirmed`: the user
         *     confirmed an assisted delist. Only these two count as done. `pending`: delisting or
         *     waiting to retry. `verifying`: the outcome is unknown and is being read back.
         *     `needs_user_action`: the user has to delist it in the marketplace's app. `failed`: shows
         *     the reason and a Retry. `canceled`: Listora stopped delisting it (the listing may still
         *     be live).
         * @enum {string}
         */
        KnownDelistResultState: "pending" | "verifying" | "delisted" | "user_confirmed" | "needs_user_action" | "failed" | "canceled";
        /** @description One listing of the sold item on another marketplace, and its delist. */
        DelistResult: {
            listingId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            mode: components["schemas"]["IntegrationMode"];
            state: components["schemas"]["DelistResultState"];
            /** @description For example `Delisted (confirmed by eBay)`, `Delisting... retry 2 of 6`, or `Done (you confirmed)`. */
            statusDisplay: components["schemas"]["StatusDisplay"];
            /** @description The delist operation; Retry a `failed` one with `retryOperation`. */
            operationId: components["schemas"]["Id"];
            /**
             * Format: int32
             * @description Attempts made so far (shown as "retry 2 of 6").
             */
            attempt: number;
            /** Format: int32 */
            maxAttempts: number;
            /** @description The assisted delist's task, which the user completes once they delisted it. */
            userTaskId?: components["schemas"]["Id"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description The automatic delist of one sold item's other listings after a sale (a bundle starts one
         *     run per item). `results` has one entry per listing on another marketplace that may have
         *     been live; a listing that was already ended, sold, or never published needs none.
         */
        DelistRun: {
            id: components["schemas"]["Id"];
            saleId: components["schemas"]["Id"];
            itemId: components["schemas"]["Id"];
            /** @description The marketplace the item sold on. */
            soldOn: components["schemas"]["Marketplace"];
            status: components["schemas"]["DelistRunStatus"];
            /** @description The run in one line, for example `Delisted everywhere` or `Action needed - delist on Poshmark`. */
            statusDisplay: components["schemas"]["StatusDisplay"];
            results: components["schemas"]["DelistResult"][];
            /**
             * @description True while the run is not completed 30 minutes after the sale. The app shows a
             *     banner on the home screen until it completes.
             */
            escalated: boolean;
            startedAt: components["schemas"]["Timestamp"];
            /** @description When the user was alerted again because a listing was still not delisted or confirmed 10 minutes after the sale. */
            realertedAt?: components["schemas"]["Timestamp"];
            /** @description When the alert escalated, 30 minutes after the sale. */
            escalatedAt?: components["schemas"]["Timestamp"];
            completedAt?: components["schemas"]["Timestamp"];
        };
        /**
         * @description A double sale: an item that had already sold sold again in this order. Listora cannot
         *     cancel an order, so the user cancels one of them on its marketplace (`steps`, starting at
         *     `cancelUrl`) and then completes the task (`taskId`).
         */
        DoubleSale: {
            taskId: components["schemas"]["Id"];
            /** @description The later sale, whose order the steps cancel. */
            saleId: components["schemas"]["Id"];
            itemId: components["schemas"]["Id"];
            /** @description The later sale's marketplace. */
            marketplace: components["schemas"]["Marketplace"];
            earlierSaleId: components["schemas"]["Id"];
            earlierMarketplace: components["schemas"]["Marketplace"];
            /** @description For example "Cancel the order on Depop". */
            title: string;
            steps: string[];
            /**
             * Format: uri
             * @description Where the marketplace shows the seller's orders.
             */
            cancelUrl: string;
            status: components["schemas"]["UserTaskStatus"];
            createdAt: components["schemas"]["Timestamp"];
            resolvedAt?: components["schemas"]["Timestamp"];
        };
        /**
         * @description One item of an order. For a bundle, the order's shipping, order-level fees, and
         *     shipping cost are split across its items in proportion to each item's `salePrice`.
         */
        SaleItem: {
            itemId: components["schemas"]["Id"];
            sku: string;
            /** @description The code the seller sees for the item, when it has one; `sku` is the system's own. */
            clientCode?: components["schemas"]["ClientCode"];
            title?: string;
            /**
             * Format: uri
             * @description The item's cover photo, small; absent until a photo is processed.
             */
            thumbnailUrl?: string;
            /** @description The bin the item is kept in, shown as "Find it, bin B-12"; absent when it is in none. */
            storageLocation?: components["schemas"]["StorageLocationSummary"];
            /** @description The listing the item sold through, when known. Absent for a sale recorded without one. */
            listingId?: components["schemas"]["Id"];
            /** @description This item's part of the order's sale price (for a bundle, its share of the bundle price). */
            salePrice: components["schemas"]["Money"];
            /**
             * @description What the item cost the seller. Absent when they never entered it, and for an item sold
             *     for a client, which cost the seller nothing: its `profit` counts a cost of zero.
             */
            cost?: components["schemas"]["Money"];
            /** @description This item's share of the sale's fees. Absent until the sale has fee lines. */
            fees?: components["schemas"]["Money"];
            /** @description This item's share of the payout. */
            netProceeds?: components["schemas"]["Money"];
            /** @description This item's share of the payout minus its share of `shippingCost` minus its `cost`. */
            profit?: components["schemas"]["Money"];
            /**
             * Format: int64
             * @description `profit` over `cost` in basis points (12550 is 125.5%). Absent without a profit or for a zero cost.
             */
            roiBasisPoints?: number;
            relist?: components["schemas"]["SaleRelist"];
        };
        /** @description One item of a sale recorded by hand. */
        SaleCreateItem: {
            itemId: components["schemas"]["Id"];
            /** @description The item's listing on the sale's marketplace; defaults to its newest one there. */
            listingId?: components["schemas"]["Id"];
            /** @description What this item sold for, before shipping. */
            salePrice: components["schemas"]["Money"];
        };
        /**
         * @description A `KnownSaleAction`, or an action added after this client was built. Clients hide
         *     actions they do not know.
         */
        SaleAction: components["schemas"]["KnownSaleAction"];
        /**
         * @description `confirm` (`confirmSale`), `mark_shipped` (`markSaleShipped`), `cancel` (`cancelSale`),
         *     `record_return` (`recordSaleReturn`).
         * @enum {string}
         */
        KnownSaleAction: "confirm" | "mark_shipped" | "cancel" | "record_return";
        /** @description A `KnownRelistDecision`, or a decision added after this client was built. */
        RelistDecision: components["schemas"]["KnownRelistDecision"];
        /**
         * @description `pending`: the sale was canceled or returned and the seller has not decided yet whether
         *     to relist the item. `relisted`: the seller chose marketplaces to relist on (each relist
         *     is an operation; see the item's listings). `declined`: the seller chose not to relist.
         * @enum {string}
         */
        KnownRelistDecision: "pending" | "relisted" | "declined";
        /** @description One of the item's listings, and whether Listora can relist it now. */
        RelistOption: {
            listingId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            /** @description `api`: Listora relists it. `assisted`: the user relists it in the marketplace's app. */
            mode: components["schemas"]["IntegrationMode"];
            /** @description The listing's status now, for example `Delisted (confirmed by eBay)` or `Active (confirmed by Depop)`. */
            statusDisplay: components["schemas"]["StatusDisplay"];
            /**
             * @description False while the listing is still live or a change on it is still running; the
             *     seller can relist it from the item later.
             */
            canRelist: boolean;
        };
        /**
         * @description Present once the sale was canceled or returned and the item has no other sale that
         *     stands. Listora never relists by itself: it asks, and relists only where the user
         *     chooses (`decideSaleRelist`).
         */
        SaleRelist: {
            decision: components["schemas"]["RelistDecision"];
            /** @description The item's newest listing on each marketplace. */
            options: components["schemas"]["RelistOption"][];
            decidedAt?: components["schemas"]["Timestamp"];
        };
        /**
         * @description Where the order stands between its sale and its shipping (docs/features/today.md, "Sold
         *     items"), in Listora's own record. Absent for an order with nothing to pack or ship: a
         *     canceled or returned one, and one from the sales history that no longer waits.
         */
        SaleFulfillment: {
            stage: components["schemas"]["FulfillmentStage"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            packedAt?: components["schemas"]["Timestamp"];
            shippedAt?: components["schemas"]["Timestamp"];
            /** @description `markSalePacked` is allowed. Scanning is never needed for it. */
            canPack: boolean;
            /** @description `markSaleShipped` is allowed, packed or not. */
            canShip: boolean;
            /** @description `undoSalePacked` is allowed. */
            canUndoPack: boolean;
            /** @description `undoSaleShipped` is allowed. */
            canUndoShip: boolean;
        };
        /** @description A `KnownFulfillmentStage`, or one added after this client was built. */
        FulfillmentStage: components["schemas"]["KnownFulfillmentStage"];
        /**
         * @description `to_pack`: sold and not packed. `to_ship`: packed and not shipped. `completed`: shipped.
         * @enum {string}
         */
        KnownFulfillmentStage: "to_pack" | "to_ship" | "completed";
        SaleShipment: {
            /** @description What the seller paid for the label outside the payout, when known. */
            shippingCost?: components["schemas"]["Money"];
        };
        SaleRelistChoice: {
            /** @description One entry per item to decide for. */
            items: components["schemas"]["SaleRelistItemChoice"][];
        };
        /** @description One item's answer; an empty `listingIds` means "don't relist". */
        SaleRelistItemChoice: {
            itemId: components["schemas"]["Id"];
            /** @description The listings to relist, from the item's `relist.options` with `canRelist`. */
            listingIds: components["schemas"]["Id"][];
        };
        /** @enum {string} */
        KnownFeeType: "marketplace" | "payment" | "shipping_label" | "promotion" | "tax" | "other";
        /**
         * @description A `KnownFeeType`, or a type added after this client was built. Clients show an unknown
         *     type like `other`.
         */
        FeeType: components["schemas"]["KnownFeeType"];
        /**
         * @description `actual`: reported by the marketplace. `estimated`: from Listora's fee table until the marketplace reports the actual fee.
         * @enum {string}
         */
        FeeSource: "actual" | "estimated";
        /** @description One fee deducted from the sale. */
        FeeLine: {
            type: components["schemas"]["FeeType"];
            /** @description A positive amount the seller pays. */
            amount: components["schemas"]["Money"];
            source: components["schemas"]["FeeSource"];
            /** @description What the marketplace or Listora's fee table calls it, for example "Final value fee". */
            description?: string;
            /** @description For an estimated fee, the fee table it was computed with (for example `ebay-us-2026-10-24`). */
            feeTableVersion?: string;
        };
        SaleCreate: {
            marketplace: components["schemas"]["KnownMarketplace"];
            /** @description The items of the order, each at most once; more than one for a bundle. */
            items: components["schemas"]["SaleCreateItem"][];
            shippingCharged?: components["schemas"]["Money"];
            /** @description Defaults to now. */
            soldAt?: components["schemas"]["Timestamp"];
            externalOrderId?: string;
        };
        /**
         * @description One marketplace order. It has one or more items (a bundle has several). Money values
         *     that depend on fees are absent until they are known.
         */
        Sale: {
            id: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            externalOrderId?: string;
            items: components["schemas"]["SaleItem"][];
            soldAt: components["schemas"]["Timestamp"];
            /** @description The order's sale price before fees, the sum of `items[].salePrice`. */
            salePrice: components["schemas"]["Money"];
            /** @description What the buyer paid for shipping. */
            shippingCharged?: components["schemas"]["Money"];
            /**
             * @description Every fee deducted from the payout. Estimated from Listora's fee table when the sale
             *     is recorded, and replaced by the marketplace's actual fees once it reports them.
             *     Absent for a sale without fee lines.
             */
            fees?: components["schemas"]["FeeLine"][];
            /** @description True while any fee is an estimate; `netProceeds` and `profit` are estimates then too. */
            feesEstimated?: boolean;
            /**
             * @description What the seller paid to ship outside the payout, for example a label bought
             *     separately. A label the marketplace deducts is a `shipping_label` fee instead.
             */
            shippingCost?: components["schemas"]["Money"];
            /** @description The payout, `salePrice` plus `shippingCharged` minus `fees`. Absent until the fees are known. */
            netProceeds?: components["schemas"]["Money"];
            /**
             * @description `netProceeds` minus `shippingCost` minus the items' `cost`. Absent until
             *     `netProceeds` is known and every item of the seller's own has a cost. An item sold for
             *     a client cost the seller nothing, so it counts a cost of zero and never keeps the profit
             *     waiting.
             */
            profit?: components["schemas"]["Money"];
            /**
             * @description The total cost of the seller's own items in the sale. Absent when one of them has none,
             *     and when every item was sold for a client.
             */
            cost?: components["schemas"]["Money"];
            /**
             * Format: int64
             * @description `profit` over `cost` in basis points. Absent without a profit or for a zero cost.
             */
            roiBasisPoints?: number;
            detectionSource: components["schemas"]["SaleDetectionSource"];
            /**
             * @description The figures the seller corrected (`correctSale`), absent when there is none. On a sale
             *     Listora read from a marketplace, every other figure is as the marketplace reported it;
             *     fees she corrected are hers whatever each fee line's `source` says.
             */
            correctedFigures?: components["schemas"]["SaleFigure"][];
            status: components["schemas"]["SaleStatus"];
            shipBy?: components["schemas"]["Timestamp"];
            fulfillment?: components["schemas"]["SaleFulfillment"];
            /** @description What the seller can do with the sale now, in display order. */
            availableActions: components["schemas"]["SaleAction"][];
            confirmedAt?: components["schemas"]["Timestamp"];
            shippedAt?: components["schemas"]["Timestamp"];
            canceledAt?: components["schemas"]["Timestamp"];
            returnedAt?: components["schemas"]["Timestamp"];
            /** @description True when an item of the order had already sold; the user must cancel one sale (`doubleSales`). */
            isDoubleSale: boolean;
            /** @description One per item of the order that this sale started a delist for; none for an item that had already sold. */
            delistRuns: components["schemas"]["DelistRun"][];
            /** @description One per item of the order that had already sold. */
            doubleSales: components["schemas"]["DoubleSale"][];
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description A `KnownSaleFigure`, or a figure added after this client was built. Clients ignore figures
         *     they do not know.
         */
        SaleFigure: components["schemas"]["KnownSaleFigure"];
        /**
         * @description A figure of a sale the seller can correct (`correctSale`): `sale_price` (what an item sold
         *     for), `sold_at` (the day), `marketplace` (where it sold), `shipping_charged` (the shipping
         *     the buyer paid), `fees`, `shipping_cost` (the label cost).
         * @enum {string}
         */
        KnownSaleFigure: "sale_price" | "sold_at" | "marketplace" | "shipping_charged" | "fees" | "shipping_cost";
        /**
         * @description The figures of a sale to correct (`correctSale`). Each one is optional: a figure left out
         *     stays as it is.
         */
        SaleFigures: {
            /** @description When it sold; never in the future. */
            soldAt?: components["schemas"]["Timestamp"];
            /**
             * @description Where it sold. Only for a sale the seller marked sold herself (`detectionSource`
             *     `manual`); the sale's items lose the link to their listing on the first marketplace,
             *     and no listing changes.
             */
            marketplace?: components["schemas"]["KnownMarketplace"];
            /** @description What an item of the sale sold for; an item left out keeps its price. */
            items?: components["schemas"]["SaleItemPrice"][];
            /** @description What the buyer paid for shipping. */
            shippingCharged?: components["schemas"]["Money"];
            /**
             * @description The sale's fees as one amount, never more than what the buyer paid. They replace the
             *     sale's fee lines with one line, and a marketplace's fees reported later do not
             *     replace them.
             */
            fees?: components["schemas"]["Money"];
            /** @description What the label cost outside the payout. */
            shippingCost?: components["schemas"]["Money"];
        };
        SaleItemPrice: {
            itemId: components["schemas"]["Id"];
            salePrice: components["schemas"]["Money"];
        };
        SalePage: {
            data: components["schemas"]["Sale"][];
            /** @description Present when there are more results. */
            nextCursor?: string;
        };
        /**
         * @description A `KnownProfitGranularity`, or a bucket size added after this client was built. Clients
         *     label an unknown granularity's buckets by their `start` date.
         */
        ProfitGranularity: components["schemas"]["KnownProfitGranularity"];
        /**
         * @description The size of each `series` bucket, chosen by the server from the period's length: `day` up
         *     to 31 days, `week` (Monday to Sunday) up to 184 days, `month` beyond.
         * @enum {string}
         */
        KnownProfitGranularity: "day" | "week" | "month";
        /** @description The period the report covers, in the seller's time zone. */
        ProfitPeriod: {
            /**
             * Format: date
             * @description The period's first day.
             */
            from: string;
            /**
             * Format: date
             * @description The period's last day (inclusive).
             */
            to: string;
            /** @description The IANA time zone the days are counted in, for example `America/New_York`. */
            timeZone: string;
            granularity: components["schemas"]["ProfitGranularity"];
        };
        /** @description One of the lines that add up to what the seller keeps. */
        SellerKeepPart: {
            /** @description The line's name, shown as given, for example `Clients' share`. */
            label: string;
            /** @description Signed as it enters the sum; an amount taken off is negative. */
            amount: components["schemas"]["Money"];
        };
        /**
         * @description What the seller keeps of some sales once their clients' shares are off: the profit of the
         *     seller's own items plus the seller's share of each client's item
         *     (docs/features/consignment.md). Present only for an account with clients; a seller without
         *     one keeps the whole profit. The shares are the statement lines' own: frozen once a
         *     statement is paid, computed from the sale before that, so for a calendar month `amount` is
         *     `TakeHome.takeHome` before supplies. Every word is the server's and is shown as given.
         *     `parts` add up to `amount`: the whole shop's profit (a client's item at no cost), the
         *     clients' share taken off, and, when it is not zero, what paid statements add or take off
         *     that the sales standing now do not show (a return after payout, a sale paid out and
         *     returned since, a paid line whose sale changed later).
         */
        SellerKeep: {
            /** @description The figure's name, `You keep`. */
            label: string;
            /**
             * @description Absent only in a year report (`ReportTotals.keep`) while a fee or cost it counts is not
             *     final; `note` then says why and `parts` is empty.
             */
            amount?: components["schemas"]["Money"];
            parts: components["schemas"]["SellerKeepPart"][];
            /** @description True while a sale `amount` counts has estimated fees; `amount` is then an estimate too. */
            estimated: boolean;
            /** @description A sentence to show with the figure, when there is one, for example that it is an estimate. */
            note?: string;
        };
        /**
         * @description The period's totals over its sales that stand (detected, confirmed, or shipped; a canceled
         *     or returned sale counts nowhere). `netProfit` is `revenue` minus `fees`, `shipping`, and
         *     `costOfGoods`, so the lines always add up. An item sold without a cost counts as zero cost
         *     (`missingCostCount` says how many, and the profit is overstated by their cost). A client's
         *     item cost the seller nothing: it counts at no cost and is never one of `missingCostCount`.
         *     For an account with clients these are the whole shop's totals, before the clients' shares;
         *     `keep` is the seller's own figure, and the one to lead with.
         */
        ProfitSummary: {
            /** @description What buyers paid: the sale prices plus the shipping they paid. */
            revenue: components["schemas"]["Money"];
            /** @description Every fee line except shipping labels (marketplace, payment, promotion, tax, other). */
            fees: components["schemas"]["Money"];
            /**
             * @description What the seller paid to ship: labels the marketplace deducted (`shipping_label` fee
             *     lines) plus labels bought outside the payout (`Sale.shippingCost`).
             */
            shipping: components["schemas"]["Money"];
            /** @description The sold items' costs (an item without a cost adds nothing). */
            costOfGoods: components["schemas"]["Money"];
            netProfit: components["schemas"]["Money"];
            /**
             * Format: int64
             * @description `netProfit` over `costOfGoods` in basis points (12550 is 125.5%). Absent for a zero cost
             *     of goods, and with `keep`: clients' items earn at no cost, so the ratio says nothing.
             */
            roiBasisPoints?: number;
            /**
             * Format: int32
             * @description Orders (a bundle is one).
             */
            salesCount: number;
            /** Format: int32 */
            itemsSold: number;
            /**
             * Format: int32
             * @description Sold items with no cost entered; their cost counts as zero.
             */
            missingCostCount: number;
            /** @description The sale prices over `itemsSold`. Absent when nothing sold. */
            averageSalePrice?: components["schemas"]["Money"];
            /** @description `netProfit` over `itemsSold`. Absent when nothing sold. */
            averageProfitPerItem?: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description Whole days from an item's first listing (or, never listed through Listora, from when it
             *     was added) to its sale, averaged over the items sold. Absent when nothing sold.
             */
            averageDaysToSell?: number;
            /**
             * Format: int32
             * @description `itemsSold` over `itemsSold` plus the items listed now that were added by the period's
             *     end (an item given back to its client is not one), in basis points. Absent when both
             *     are zero.
             */
            sellThroughBasisPoints?: number;
            /** @description True while any of the period's fee lines is an estimate; the profit is then an estimate too. */
            feesEstimated: boolean;
            keep?: components["schemas"]["SellerKeep"];
        };
        /** @description One bucket of the period's series (see `ProfitPeriod.granularity`). */
        ProfitBucket: {
            /**
             * Format: date
             * @description The bucket's first day (the period's first day for a partial first bucket).
             */
            start: string;
            revenue: components["schemas"]["Money"];
            netProfit: components["schemas"]["Money"];
            /**
             * @description What the seller keeps of the bucket (`SellerKeep.amount`); present with
             *     `ProfitSummary.keep`. The buckets' add up to it.
             */
            keep?: components["schemas"]["Money"];
            /** Format: int32 */
            itemsSold: number;
        };
        /**
         * @description The seller's own totals on one marketplace. Only totals: no ranking, share, or speed, so
         *     no marketplace's performance is presented relative to another's (eBay's API License
         *     Agreement restricts that without eBay's consent). With `ProfitSummary.keep`, a marketplace
         *     with no sale in the period is still listed, with zero totals, when a return after payout
         *     fell in it there.
         */
        MarketplaceProfit: {
            marketplace: components["schemas"]["Marketplace"];
            /** Format: int32 */
            salesCount: number;
            /** Format: int32 */
            itemsSold: number;
            revenue: components["schemas"]["Money"];
            fees: components["schemas"]["Money"];
            shipping: components["schemas"]["Money"];
            costOfGoods: components["schemas"]["Money"];
            netProfit: components["schemas"]["Money"];
            /**
             * @description What the seller keeps of the marketplace's sales (`SellerKeep.amount`); present with
             *     `ProfitSummary.keep`. The marketplaces' add up to it.
             */
            keep?: components["schemas"]["Money"];
        };
        /** @description The period's sold items of one brand or one category. */
        ProfitGroup: {
            /** @description The brand as entered, or the category path (`ItemDetails.category`). */
            key: string;
            /** Format: int32 */
            itemsSold: number;
            revenue: components["schemas"]["Money"];
            netProfit: components["schemas"]["Money"];
            /**
             * Format: int64
             * @description `netProfit` over the items' cost in basis points. Absent for a zero cost.
             */
            roiBasisPoints?: number;
            /** Format: int32 */
            averageDaysToSell?: number;
        };
        /**
         * @description Groups ranked by net profit: up to five `best` (highest first) and up to five `worst`
         *     (lowest first), never the same group in both. Items without a brand or category are left
         *     out.
         */
        ProfitRanking: {
            best: components["schemas"]["ProfitGroup"][];
            worst: components["schemas"]["ProfitGroup"][];
        };
        /** @description Unsold items in inventory longer than the bucket's age, and the money tied up in them. */
        DeadStockBucket: {
            /** Format: int32 */
            itemCount: number;
            /** @description The items' total cost (an item without a cost adds nothing). */
            cost: components["schemas"]["Money"];
            /** Format: int32 */
            missingCostCount: number;
        };
        DeadStockItem: {
            itemId: components["schemas"]["Id"];
            sku: components["schemas"]["Sku"];
            /** @description The code the seller sees for the item, when it has one; `sku` is the system's own. */
            clientCode?: components["schemas"]["ClientCode"];
            title?: string;
            /**
             * Format: int32
             * @description Whole days since the item was bought (its purchase date) or, without one, added.
             */
            ageDays: number;
            cost?: components["schemas"]["Money"];
            status: components["schemas"]["ItemStatus"];
        };
        /**
         * @description Active inventory (draft, ready, or listed, and not given back to a client) that has not
         *     sold, by age today, whatever the report's period.
         */
        DeadStock: {
            over60Days: components["schemas"]["DeadStockBucket"];
            over90Days: components["schemas"]["DeadStockBucket"];
            /** @description The oldest items over 60 days, oldest first. */
            oldest: components["schemas"]["DeadStockItem"][];
        };
        ProfitReport: {
            period: components["schemas"]["ProfitPeriod"];
            summary: components["schemas"]["ProfitSummary"];
            /** @description One bucket per day, week, or month of the period, in order, including empty ones. */
            series: components["schemas"]["ProfitBucket"][];
            /** @description The marketplaces with a sale in the period, in the fixed `KnownMarketplace` order (never ranked). */
            marketplaces: components["schemas"]["MarketplaceProfit"][];
            brands: components["schemas"]["ProfitRanking"];
            categories: components["schemas"]["ProfitRanking"];
            deadStock: components["schemas"]["DeadStock"];
            /**
             * @description Present with `ProfitSummary.keep`: a sentence, shown as given, saying which of the
             *     report's numbers still count the whole sale before the clients' shares (the averages
             *     and the brand and category rankings).
             */
            wholeShopNote?: string;
        };
        /**
         * @description The totals of some of the year's sales that stand. Revenue, shipping, and the counts are
         *     always known. A number Listora cannot compute reliably is absent rather than guessed:
         *     `fees` while any of the sales' fees are still the fee table's estimate or not known at all
         *     (`feesUnknownCount` says how many sales), `costOfGoods` while any sold item has no cost
         *     (`missingCostCount` says how many), and `netProfit` while either is absent. When all are
         *     present, `netProfit` is `revenue` minus `fees`, `shipping`, and `costOfGoods`. A client's
         *     item cost the seller nothing: it counts at no cost and is never one of `missingCostCount`.
         *     For an account with clients these are the whole shop's totals, before the clients' shares;
         *     `keep` is the seller's own figure, and the one to lead with.
         */
        ReportTotals: {
            /**
             * Format: int32
             * @description Orders (a bundle is one).
             */
            salesCount: number;
            /** Format: int32 */
            itemsSold: number;
            /** @description What buyers paid: the sale prices plus the shipping they paid. */
            revenue: components["schemas"]["Money"];
            /**
             * @description What the seller paid to ship: labels the marketplace deducted plus labels bought
             *     outside the payout (`Sale.shippingCost`).
             */
            shipping: components["schemas"]["Money"];
            /**
             * @description The marketplaces' fees except shipping labels. Absent while any sale's fees are not the
             *     marketplace's own.
             */
            fees?: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description Sales whose fees are still an estimate or not known at all.
             */
            feesUnknownCount: number;
            /**
             * @description The sold items' costs; a haul item's cost is its share of the haul. Absent while any
             *     sold item has no cost.
             */
            costOfGoods?: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description Sold items with no cost entered.
             */
            missingCostCount: number;
            /** @description Absent while `fees` or `costOfGoods` is. */
            netProfit?: components["schemas"]["Money"];
            /**
             * @description What the seller keeps of these sales; present only for an account with clients. A
             *     report guesses nothing, so its `amount` is absent while a fee or cost it counts is not
             *     final.
             */
            keep?: components["schemas"]["SellerKeep"];
        };
        /** @description One calendar month of the year. */
        MonthReport: {
            /** @description The month, `YYYY-MM`. */
            month: string;
            totals: components["schemas"]["ReportTotals"];
        };
        /**
         * @description The seller's own totals on one marketplace for the year. Only totals: no ranking or share,
         *     so no marketplace's performance is presented relative to another's (eBay's API License
         *     Agreement restricts that without eBay's consent).
         */
        MarketplaceReport: {
            marketplace: components["schemas"]["Marketplace"];
            totals: components["schemas"]["ReportTotals"];
        };
        /** @description A calendar year in the seller's time zone. */
        YearReport: {
            /** Format: int32 */
            year: number;
            /** @description The IANA time zone the days are counted in. */
            timeZone: string;
            total: components["schemas"]["ReportTotals"];
            /** @description All twelve months, January first; a month without sales has zero totals. */
            months: components["schemas"]["MonthReport"][];
            /**
             * @description Each marketplace with a sale in the year, in the fixed `Marketplace` order. With
             *     `ReportTotals.keep`, also one with no sale where a return after payout fell in the year.
             */
            marketplaces: components["schemas"]["MarketplaceReport"][];
            expenses: components["schemas"]["YearExpenses"];
            /**
             * @description `total.netProfit` less `expenses.total` or, for an account with clients, what the
             *     seller keeps (`total.keep.amount`) less `expenses.total`. Absent while either is absent.
             */
            netAfterExpenses?: components["schemas"]["Money"];
        };
        /**
         * @description A CSV file (RFC 4180: comma-separated, double-quoted where needed, CRLF line ends, UTF-8
         *     with a byte order mark so spreadsheet apps read accents right). The first row names the
         *     columns. Amounts are plain decimal dollars (`12.50`), days are `YYYY-MM-DD`, and a text cell
         *     that a spreadsheet would read as a formula starts with an apostrophe.
         */
        CsvExport: {
            /** @description The name to save it as, for example `listora-sales-2026.csv`. */
            fileName: string;
            /**
             * Format: int32
             * @description Rows after the header.
             */
            rowCount: number;
            /** @description The file's text. */
            content: string;
        };
        /**
         * @description The year's business expenses (docs/features/expenses.md) by the day each was incurred:
         *     miles driven, priced at the year's mileage rate, and money spent, by category. `total` is
         *     absent while the miles have no rate.
         */
        YearExpenses: {
            mileage: components["schemas"]["MileageTotals"];
            /** @description All money spent. */
            spent: components["schemas"]["Money"];
            /** @description Money spent per category, the largest first. */
            categories: components["schemas"]["SpendCategory"][];
            /** @description The mileage deduction plus `spent`; absent while the deduction is. */
            total?: components["schemas"]["Money"];
        };
        MileageTotals: {
            /** Format: int32 */
            miles: number;
            /**
             * Format: int32
             * @description Mileage entries.
             */
            trips: number;
            rate: components["schemas"]["MileageRate"];
            /** @description The miles at the rate, rounded to the cent; absent while the year has no rate. */
            deduction?: components["schemas"]["Money"];
        };
        SpendCategory: {
            category: string;
            spent: components["schemas"]["Money"];
            /** Format: int32 */
            count: number;
        };
        /**
         * @description A business expense for the seller's taxes (docs/features/expenses.md): money spent
         *     (`amount`), or miles driven (`miles`), which Reports prices at the year's mileage rate.
         *     Exactly one of `amount` and `miles` is present.
         */
        Expense: {
            id: components["schemas"]["Id"];
            /**
             * Format: date
             * @description The seller's day of the expense.
             */
            incurredOn: string;
            /** @description What it was for, as the seller named it (`Mileage` for miles), for example `Parking`. */
            category: string;
            description?: string;
            /** @description The money spent; absent for miles. */
            amount?: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description The miles driven; absent for money spent.
             */
            miles?: number;
            /** @description The sourcing run it was entered at checkout for, while the run is kept. */
            sourcingRunId?: components["schemas"]["Id"];
            createdAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description An expense as the seller enters it: exactly one of `amount` (money spent) and `miles`
         *     (miles driven); both or neither is `422`.
         */
        ExpenseWrite: {
            /**
             * Format: date
             * @description The seller's day of the expense.
             */
            incurredOn: string;
            /** @description What it was for, for example `Parking`, `Supplies`, or `Mileage`. */
            category: string;
            description?: string;
            /** @description The money spent, at least 1 cent. */
            amount?: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description The miles driven, in whole miles.
             */
            miles?: number;
        };
        /** @description A year's expenses, oldest day first. */
        ExpenseList: {
            /** Format: int32 */
            year: number;
            expenses: components["schemas"]["Expense"][];
        };
        /**
         * @description The standard mileage rate for a year, in tenths of a cent per mile (`725` is 72.5 cents).
         *     The seller's own when they set one (`setBySeller`), otherwise the IRS business rate Listora
         *     knows for the year. Absent `tenthCentsPerMile` means Listora knows no rate for the year and
         *     the seller has set none, so the year's miles are not priced.
         */
        MileageRate: {
            /** Format: int32 */
            year: number;
            /** Format: int32 */
            tenthCentsPerMile?: number;
            setBySeller: boolean;
            /**
             * Format: int32
             * @description The IRS business rate Listora knows for the year, when it knows one.
             */
            irsTenthCentsPerMile?: number;
        };
        MileageRateWrite: {
            /**
             * Format: int32
             * @description The rate in tenths of a cent per mile, for example `725` for 72.5 cents.
             */
            tenthCentsPerMile: number;
        };
        /** @description Money spent on a sourcing trip other than the haul, for example parking or an entry fee. */
        SourcingSpend: {
            category: string;
            /** @description At least 1 cent. */
            amount: components["schemas"]["Money"];
            description?: string;
        };
        /**
         * @description A `KnownUserTaskKind`, or a kind added after this client was built. Clients show an
         *     unknown task's `title`, `instructions`, and `deepLink`, and ask the user to update
         *     the app to complete it.
         */
        UserTaskKind: components["schemas"]["KnownUserTaskKind"];
        /**
         * @description `resolve_double_sale`: an item sold twice; the user cancels one of the orders (the
         *     task's sale is the later one) and completes the task.
         *
         *     `answer_offer`: a buyer's offer waits on the seller (`offer`); the seller answers it with
         *     `answerOffer` (or in the marketplace's app, `deepLink`). The task closes by itself once the
         *     answer is read back or the marketplace no longer shows the offer waiting; `completeTask`
         *     refuses it, and `dismissTask` only hides it (the offer stays open on the marketplace).
         * @enum {string}
         */
        KnownUserTaskKind: "list_manually" | "delist_manually" | "edit_manually" | "confirm_sale" | "reconnect" | "review_match" | "resolve_double_sale" | "answer_offer";
        /** @enum {string} */
        UserTaskStatus: "open" | "completed" | "dismissed";
        /**
         * @description `urgent` for delists after a sale (pushed, and re-alerted until done).
         * @enum {string}
         */
        UserTaskUrgency: "normal" | "urgent";
        /** @description One value the user copies into the marketplace app with one tap. */
        CopyField: {
            label: string;
            value: string;
        };
        /** @description Everything the user needs to do the task by hand. */
        CopyAssist: {
            fields: components["schemas"]["CopyField"][];
            /** @description Photos to save to the camera roll, in posting order. */
            photos: components["schemas"]["Photo"][];
        };
        UserTask: {
            id: components["schemas"]["Id"];
            kind: components["schemas"]["UserTaskKind"];
            status: components["schemas"]["UserTaskStatus"];
            urgency: components["schemas"]["UserTaskUrgency"];
            /** @description For example "Sold on Depop - delist on Poshmark". */
            title: string;
            instructions?: string;
            marketplace?: components["schemas"]["Marketplace"];
            itemId?: components["schemas"]["Id"];
            item?: components["schemas"]["UserTaskItem"];
            listingId?: components["schemas"]["Id"];
            operationId?: components["schemas"]["Id"];
            /**
             * @description For a completed `confirm_sale` or `review_match` of a sale email, the sale it recorded;
             *     for `resolve_double_sale`, the later sale.
             */
            saleId?: components["schemas"]["Id"];
            saleEmail?: components["schemas"]["UserTaskSaleEmail"];
            /** @description For an `answer_offer` task, the offer and the newest answer to it. */
            offer?: components["schemas"]["Offer"];
            /**
             * Format: uri
             * @description Opens the right screen in the marketplace app or site.
             */
            deepLink?: string;
            copyAssist?: components["schemas"]["CopyAssist"];
            dueAt?: components["schemas"]["Timestamp"];
            createdAt: components["schemas"]["Timestamp"];
            completedAt?: components["schemas"]["Timestamp"];
        };
        /** @description The item a task is about, enough to show it in the task inbox. */
        UserTaskItem: {
            id: components["schemas"]["Id"];
            sku: components["schemas"]["Sku"];
            /** @description The code the seller sees for the item, when it has one; `sku` is the system's own. */
            clientCode?: components["schemas"]["ClientCode"];
            title?: string;
            coverPhoto?: components["schemas"]["Photo"];
        };
        /** @description A `KnownUserTaskSaleEmailReason`, or one added after this client was built. */
        UserTaskSaleEmailReason: components["schemas"]["KnownUserTaskSaleEmailReason"];
        /**
         * @description Why a sale email waits for the user:
         *
         *     - `ask_before_delist`: it matched `item`, and the user asked to confirm sale emails first
         *       (a `confirm_sale` task). Completing it records the sale and delists the item everywhere
         *       else; dismissing it records nothing.
         *     - `ambiguous_match`: it could be any of `candidates` (a `review_match` task).
         *     - `unknown_format`: Listora cannot read it (a `review_match` task, no `candidates`).
         * @enum {string}
         */
        KnownUserTaskSaleEmailReason: "ask_before_delist" | "ambiguous_match" | "unknown_format";
        /**
         * @description What a forwarded sale email said, for a `confirm_sale` or `review_match` task: its parsed
         *     details and a short excerpt with the buyer's details removed (Listora keeps nothing more of
         *     the email).
         */
        UserTaskSaleEmail: {
            reason: components["schemas"]["UserTaskSaleEmailReason"];
            receivedAt: components["schemas"]["Timestamp"];
            excerpt: string;
            /** @description The item's title as the email gave it. */
            title?: string;
            salePrice?: components["schemas"]["Money"];
            soldAt?: components["schemas"]["Timestamp"];
            orderNumber?: string;
            /** @description The items an ambiguous email could be; the user picks one with `matchedItemId`. */
            candidates: components["schemas"]["UserTaskItem"][];
        };
        /**
         * @description The user's confirmation and, for some kinds, their decision. Which properties apply
         *     depends on the task's `kind`; a property that does not apply is
         *     `422 validation_failed`.
         *
         *     - `list_manually`: optional `externalUrl`, the new listing's URL on the task's
         *       marketplace (links the listing, so later tasks open it); `422 validation_failed` when
         *       it is not a listing on that marketplace, and `409 already_exists` when another listing
         *       already has it.
         *     - `review_match`: the user's choice, `matchedItemId` and/or `matchedListingId`, or
         *       `rejectMatch: true` when nothing matches. Exactly one of the two is required. For a sale
         *       email, the chosen item's sale is recorded and delisted everywhere else; `422` when the
         *       email shows no price and the item has no listing price on that marketplace.
         *     - `confirm_sale`: optional `saleCorrection` when the detected details are wrong. For a sale
         *       email, completing it records the sale and delists the item everywhere else.
         *     - `delist_manually`, `edit_manually`, `reconnect`, `resolve_double_sale`: nothing besides
         *       `note`.
         *     - Every kind: optional `note`.
         */
        UserTaskCompletion: {
            /** Format: uri */
            externalUrl?: string;
            matchedItemId?: components["schemas"]["Id"];
            matchedListingId?: components["schemas"]["Id"];
            rejectMatch?: boolean;
            saleCorrection?: components["schemas"]["SaleCorrection"];
            note?: string;
        };
        /** @description Corrected sale details; a property that is absent keeps the detected value. */
        SaleCorrection: {
            /** @description The order's sale price; for a bundle it is split across the items in proportion. */
            salePrice?: components["schemas"]["Money"];
            soldAt?: components["schemas"]["Timestamp"];
            externalOrderId?: string;
        };
        UserTaskPage: {
            data: components["schemas"]["UserTask"][];
            /** @description Present when there are more results. */
            nextCursor?: string;
        };
        /**
         * @description A `KnownInviteStatus`, or a status added after this client was built. Clients show
         *     `statusDisplay` as given.
         */
        InviteStatus: components["schemas"]["KnownInviteStatus"];
        /**
         * @description - `open`: nobody has redeemed it yet.
         *     - `expired`: nobody redeemed it before `expiresAt`.
         *     - `redeemed`: the invitee entered the code and their `email`, and has not signed in yet.
         *     - `active`: the invitee signed in; their own account exists.
         *     - `revoked`: revoked by the account (`revokedAt`); with an `email`, that person can no
         *       longer sign in.
         * @enum {string}
         */
        KnownInviteStatus: "open" | "expired" | "redeemed" | "active" | "revoked";
        /** @description A `KnownInviteAction`, or an action added after this client was built (hide it). */
        InviteAction: components["schemas"]["KnownInviteAction"];
        /**
         * @description - `revoke`: `revokeInvite`.
         *     - `restore`: `restoreInvite`.
         * @enum {string}
         */
        KnownInviteAction: "revoke" | "restore";
        /**
         * @description One invite of the account, and the person who joined through it. The code itself is never
         *     shown again after `createInvite`; `codeHint` (its last four characters) tells invites apart.
         */
        Invite: {
            id: components["schemas"]["Id"];
            /** @description Who it is for, as the inviter wrote it, for example "Maria". */
            label?: string;
            /** @description The code's last four characters. */
            codeHint: string;
            status: components["schemas"]["InviteStatus"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            /** @description The invitee's email, once they redeemed it. */
            email?: string;
            expiresAt?: components["schemas"]["Timestamp"];
            redeemedAt?: components["schemas"]["Timestamp"];
            joinedAt?: components["schemas"]["Timestamp"];
            revokedAt?: components["schemas"]["Timestamp"];
            availableActions: components["schemas"]["InviteAction"][];
            createdAt: components["schemas"]["Timestamp"];
        };
        InviteList: {
            /** @description Whether this account may create invites. */
            canInvite: boolean;
            data: components["schemas"]["Invite"][];
        };
        InviteCreate: {
            /** @description Who it is for, to tell invites apart. */
            label?: string;
            /**
             * Format: int32
             * @description Days until an unredeemed invite stops working; absent means it never expires.
             */
            expiresInDays?: number;
        };
        CreatedInvite: {
            invite: components["schemas"]["Invite"];
            /**
             * @description The one-time code, for example `K7QD-3M9P-XW2T-H8RA`, shown only in this answer.
             *     Anyone with it can redeem the invite until it is used, so share it with that person only.
             */
            code: string;
            /**
             * Format: uri
             * @description Opens the app's sign-up with the code filled in (`listora://invite/<code>`).
             */
            link: string;
            /** @description A message to share with the invitee, with the code and how to use it. */
            message: string;
        };
        InviteRedeem: {
            /** @description The code as typed; case, spaces, and dashes do not matter. */
            code: string;
            /**
             * Format: email
             * @description The invitee's own email, which they sign in with.
             */
            email: string;
        };
        /**
         * @description A `KnownInviteRedemptionStatus`, or one added after this client was built (show `message`
         *     and let the person redeem again).
         */
        InviteRedemptionStatus: components["schemas"]["KnownInviteRedemptionStatus"];
        /**
         * @description - `ready`: sign in with `email` now; the one-time code is emailed there.
         *     - `email_verification_sent`: the sign-in codes cannot reach `email` yet. A verification
         *       email from Amazon Web Services was sent there: open its link, then redeem again.
         * @enum {string}
         */
        KnownInviteRedemptionStatus: "ready" | "email_verification_sent";
        InviteRedemption: {
            /** @description The email the invite now belongs to, lowercase; sign in with it. */
            email: string;
            status: components["schemas"]["InviteRedemptionStatus"];
            /** @description What to do next, in words to show as is. */
            message: string;
        };
        /**
         * @description A `KnownSaleEmailStatus`, or a status added after this client was built. Clients show
         *     `statusDisplay` as given.
         */
        SaleEmailStatus: components["schemas"]["KnownSaleEmailStatus"];
        /**
         * @description - `unavailable`: this Listora receives no email yet (no `address`).
         *     - `not_set_up`: no email has reached the address yet.
         *     - `confirming`: the email provider sent its forwarding confirmation (`confirmation`); the
         *       user confirms it in their provider's settings.
         *     - `working`: a marketplace email passed Listora's sender checks, so forwarding works.
         * @enum {string}
         */
        KnownSaleEmailStatus: "unavailable" | "not_set_up" | "confirming" | "working";
        /**
         * @description The email provider's forwarding confirmation, sent to the Listora address: the user types
         *     the `code` into their provider's settings, or opens `url` (always on the provider's own
         *     domain, from a message whose sender checks passed). Listora never opens the link itself.
         */
        SaleEmailConfirmation: {
            /** @description For example "Gmail". */
            provider: string;
            code?: string;
            /** Format: uri */
            url?: string;
            receivedAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description Email sale detection: the account's private forwarding address, how to forward the
         *     marketplaces' sold emails to it, what has arrived, and the "ask before auto-delist"
         *     setting. A sold email from Poshmark, Mercari, or Depop that passes Listora's sender checks
         *     (SPF and the marketplace's DKIM signature) records the sale and delists the item everywhere
         *     else within minutes, or with `askBeforeDelist` makes a confirm task first.
         */
        SaleEmails: {
            /** @description The account's own forwarding address; absent while `status` is `unavailable`. */
            address?: string;
            status: components["schemas"]["SaleEmailStatus"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            /**
             * @description When true, a sale email makes a `confirm_sale` task instead of recording the sale and
             *     delisting at once. False by default.
             */
            askBeforeDelist: boolean;
            /** @description How to set forwarding up, in order, worded for the user. */
            steps: string[];
            /** @description The email search that finds the marketplaces' sold emails, for the forwarding filter. */
            filter: string;
            /** @description Present while the provider's confirmation waits for the user (`confirming`). */
            confirmation?: components["schemas"]["SaleEmailConfirmation"];
            lastSaleEmailAt?: components["schemas"]["Timestamp"];
            lastEmailAt?: components["schemas"]["Timestamp"];
        };
        SaleEmailSettingsReplace: {
            askBeforeDelist: boolean;
        };
        /**
         * @description A `KnownTodayCardKind`, or a card added after this client was built. Clients show an
         *     unknown card's `title`, `detail`, and action generically.
         */
        TodayCardKind: components["schemas"]["KnownTodayCardKind"];
        /**
         * @description `delist`: an item sold and is not delisted (or confirmed) everywhere else yet.
         *     `ship`: a sold item that is not shipped. `sold_unrecorded`: a listing its marketplace shows
         *     as sold while Listora has no sale of it (the seller marked it as sold there by hand, because
         *     it sold somewhere else); the seller says where it sold with Mark as sold on the item, or
         *     relists it. `reconnect`: a marketplace connection only the
         *     seller can fix (`reauth_required` or `revoked`). `sales_unchecked`: a working shop whose
         *     sales Listora last checked more than a day ago (or not once, a day after it was linked), so
         *     a sale made there since is not in Listora; gone with the next check that gets through.
         *     `review_drafts`: items still in `draft`.
         *     The cards about a client's pickup (docs/features/pickups.md), one per pickup:
         *     `finish_listing`: items not on a marketplace yet as the pickup's 2 weeks to list run out.
         *     `pickup_heads_up`: unsold items from day 75. `give_back`: unsold items whose 90 days ended.
         *     Every card is something the seller can do: Listora's
         *     own background problems (sale checks that fail or stall) are for the owner's alerts and the
         *     support views, never a card. `sales_unchecked` says the fact the seller can act on, never
         *     its cause.
         * @enum {string}
         */
        KnownTodayCardKind: "delist" | "ship" | "sold_unrecorded" | "reconnect" | "sales_unchecked" | "review_drafts" | "give_back" | "finish_listing" | "pickup_heads_up";
        /**
         * @description A `KnownTodayUrgency`, or a level added after this client was built, which clients show
         *     like `normal`.
         */
        TodayUrgency: components["schemas"]["KnownTodayUrgency"];
        /**
         * @description `urgent`: needs the seller now (a delist that is stuck or waiting for them, a ship-by date
         *     within a day or past). `high`: soon. `normal`: when the seller has a moment.
         * @enum {string}
         */
        KnownTodayUrgency: "urgent" | "high" | "normal";
        /**
         * @description A `KnownTodayDestination`, or a screen added after this client was built. Clients that do
         *     not know it open the item when the action names one, and otherwise offer no action.
         */
        TodayDestination: components["schemas"]["KnownTodayDestination"];
        /**
         * @description `item`: the item screen (`itemId`). `sale`: the sale's screen (`saleId`; `itemId` names the
         *     item too). `marketplaces`: the marketplace connections screen (`connectionId` names the
         *     connection). `drafts`: the drafts waiting for review. `pickups`: a client's pickups and
         *     their Give back list (`clientId`).
         * @enum {string}
         */
        KnownTodayDestination: "item" | "sale" | "marketplaces" | "drafts" | "pickups";
        /** @description The card's one primary action and the screen it opens. */
        TodayAction: {
            /** @description The button's title, for example `Open sale` or `Reconnect`. */
            label: string;
            destination: components["schemas"]["TodayDestination"];
            itemId?: components["schemas"]["Id"];
            saleId?: components["schemas"]["Id"];
            connectionId?: components["schemas"]["Id"];
            clientId?: components["schemas"]["Id"];
        };
        /** @description The item a card is about. */
        TodayItem: {
            id: components["schemas"]["Id"];
            sku: components["schemas"]["Sku"];
            title?: string;
            /**
             * Format: uri
             * @description The item's cover photo, small; absent until a photo is processed.
             */
            thumbnailUrl?: string;
        };
        /** @description A `ship` card's sale and where the item is kept. */
        TodayShipment: {
            saleId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            soldAt: components["schemas"]["Timestamp"];
            /** @description The marketplace's ship-by date, when it gives one. */
            shipBy?: components["schemas"]["Timestamp"];
            location?: components["schemas"]["TodayLocation"];
        };
        /** @description Where the item is kept, for example bin `B-12`. */
        TodayLocation: {
            code: string;
            label?: string;
        };
        /** @description A `delist` card's delist run, with its honest summary. */
        TodayDelist: {
            saleId: components["schemas"]["Id"];
            delistRunId: components["schemas"]["Id"];
            soldOn: components["schemas"]["Marketplace"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            /** @description The marketplaces where it is not delisted or confirmed yet. */
            remaining: components["schemas"]["Marketplace"][];
        };
        /** @description A `reconnect` card's connection. */
        TodayConnection: {
            connectionId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            displayName?: string;
            status: components["schemas"]["ConnectionStatus"];
        };
        /** @description A `review_drafts` card's drafts. */
        TodayDrafts: {
            /** Format: int32 */
            count: number;
            oldestCreatedAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description One thing that needs the seller. A card exists only while its work is not done, so it is
         *     gone from the next summary once the work is finished. The kind's own property (`shipment`,
         *     `delist`, `connection`, `drafts`, or `pickup`) carries its facts; a `sold_unrecorded` card
         *     has its `item` and says the rest in its `title` and `detail`, and a `sales_unchecked` card
         *     says everything there, with the shop's connection named by its action.
         */
        TodayCard: {
            /** @description Stable while the card's work is the same, for example `ship:<saleItemId>`. */
            id: string;
            kind: components["schemas"]["TodayCardKind"];
            urgency: components["schemas"]["TodayUrgency"];
            title: string;
            detail?: string;
            action: components["schemas"]["TodayAction"];
            item?: components["schemas"]["TodayItem"];
            shipment?: components["schemas"]["TodayShipment"];
            delist?: components["schemas"]["TodayDelist"];
            connection?: components["schemas"]["TodayConnection"];
            drafts?: components["schemas"]["TodayDrafts"];
            pickup?: components["schemas"]["TodayPickup"];
        };
        /**
         * @description Sales in a 7-day period. Canceled and returned sales count for nothing. `profit` is the sum
         *     over the sales whose profit is known (price plus shipping charged, minus fees and the items'
         *     costs, an item sold for a client at a cost of zero); a sale without recorded fees or with
         *     an item of the seller's own without a cost is counted in `profitPendingSales` instead.
         *     `profit` is absent when no sale's profit is known. For an account with clients, `keep` is
         *     the seller's own figure, and the one to lead with.
         */
        TodayMoneyPeriod: {
            start: components["schemas"]["Timestamp"];
            end: components["schemas"]["Timestamp"];
            /**
             * Format: int32
             * @description Orders.
             */
            sales: number;
            /** Format: int32 */
            itemsSold: number;
            /** @description What the items sold for, before shipping, fees, and costs. */
            salesTotal: components["schemas"]["Money"];
            profit?: components["schemas"]["Money"];
            /** Format: int32 */
            profitPendingSales: number;
            /**
             * @description What the seller keeps of the period's sales; present only for an account with clients.
             *     It counts as the profit dashboard does: a sale's estimated fees as they are (marked
             *     `estimated`), an own item without a cost at no cost. A return after payout counts on
             *     the day it came back, in the request's `timeZone`.
             */
            keep?: components["schemas"]["SellerKeep"];
        };
        /** @description The last 7 days (`thisWeek`, ending now) next to the 7 days before (`lastWeek`). */
        TodayMoney: {
            thisWeek: components["schemas"]["TodayMoneyPeriod"];
            lastWeek: components["schemas"]["TodayMoneyPeriod"];
        };
        Today: {
            generatedAt: components["schemas"]["Timestamp"];
            /** @description Most urgent first. Empty when the seller is all caught up. */
            cards: components["schemas"]["TodayCard"][];
            money: components["schemas"]["TodayMoney"];
            /**
             * @description The sold orders by where they stand. A client that shows them leaves out the `ship`
             *     cards, which say the same one item at a time.
             */
            orders?: components["schemas"]["TodayOrders"];
            /**
             * @description Listings still for sale after their item sold that Listora could not end by itself. A
             *     client that shows them leaves out the `delist` cards. They hold up no order, and stay
             *     after it shipped until they are settled.
             */
            issues?: components["schemas"]["TodayIssue"][];
        };
        /**
         * @description Every order to pack and to ship, soonest ship-by date first and then the one sold longest
         *     ago, and the ones shipped within the last day, newest first (Sales keeps the rest).
         */
        TodayOrders: {
            toPack: components["schemas"]["TodayOrder"][];
            toShip: components["schemas"]["TodayOrder"][];
            completed: components["schemas"]["TodayOrder"][];
        };
        /** @description One sold order, with only what packing it needs. */
        TodayOrder: {
            saleId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            soldAt: components["schemas"]["Timestamp"];
            shipBy?: components["schemas"]["Timestamp"];
            /** @description What the order's items sold for, together. */
            salePrice: components["schemas"]["Money"];
            items: components["schemas"]["TodayOrderItem"][];
            fulfillment: components["schemas"]["SaleFulfillment"];
        };
        TodayOrderItem: {
            id: components["schemas"]["Id"];
            sku: components["schemas"]["Sku"];
            /** @description The code the seller sees, when the item has one. */
            clientCode?: string;
            title?: string;
            sizeLabel?: string;
            /** Format: uri */
            thumbnailUrl?: string;
            location?: components["schemas"]["TodayLocation"];
        };
        /** @description One listing still for sale after its item sold. `title` and `detail` are the server's words. */
        TodayIssue: {
            /** @description Stable while the issue lasts. */
            id: string;
            item: components["schemas"]["TodayItem"];
            saleId?: components["schemas"]["Id"];
            soldOn?: components["schemas"]["Marketplace"];
            listingId: components["schemas"]["Id"];
            /** @description The shop it is still for sale on. */
            marketplace: components["schemas"]["Marketplace"];
            title: string;
            detail: string;
            statusDisplay: components["schemas"]["StatusDisplay"];
            action: components["schemas"]["TodayIssueAction"];
            /** @description What `retry` tries again (`retryOperation`). */
            operationId?: components["schemas"]["Id"];
            /** @description The task `open_task` opens. */
            taskId?: components["schemas"]["Id"];
        };
        /**
         * @description A `KnownTodayIssueAction`, or one added after this client was built, for which a client opens
         *     the item.
         */
        TodayIssueAction: components["schemas"]["KnownTodayIssueAction"];
        /**
         * @description `retry`: `retryOperation` with `operationId`. `open_task`: the task `taskId`, which has the
         *     steps or the question. `open_item`: the item's screen.
         * @enum {string}
         */
        KnownTodayIssueAction: "retry" | "open_task" | "open_item";
        /**
         * @description The morning summary notification: once a day at `time` in `timeZone`, a push that sums up
         *     the Today screen (nothing is sent on a day with nothing to do). Until the app saves a time
         *     zone, `timeZone` is absent and no summary is sent.
         */
        TodaySummarySettings: {
            enabled: boolean;
            /** @description Wall-clock `HH:MM`, 24-hour. */
            time: string;
            /** @description An IANA time zone name, for example `America/New_York`. */
            timeZone?: string;
        };
        TodaySummarySettingsReplace: {
            enabled: boolean;
            /** @description Wall-clock `HH:MM`, 24-hour. */
            time: string;
            /** @description An IANA time zone name, for example `America/New_York` (the device's own). */
            timeZone: string;
        };
        /**
         * @description A `KnownRefreshCadence`, or a cadence added after this client was built, which clients show
         *     by name.
         */
        RefreshCadence: components["schemas"]["KnownRefreshCadence"];
        /**
         * @description How often Listora refreshes a live listing that has not sold: `off`, `every_72_hours` (the
         *     default), `daily`, `every_few_days` (every 5 days), `weekly`, or `custom` (every
         *     `customHours`).
         * @enum {string}
         */
        KnownRefreshCadence: "off" | "every_72_hours" | "daily" | "every_few_days" | "weekly" | "custom";
        /**
         * @description No refresh starts from `start` up to `end`, wall-clock in the setting's time zone. It runs
         *     past midnight when `end` comes before `start` (`22:00` to `07:00`).
         */
        QuietWindow: {
            start: string;
            end: string;
        };
        /**
         * @description How Listora refreshes the account's live listings that have not sold, within the
         *     marketplace's pace: Poshmark's share to followers, saving the listing unchanged on Mercari,
         *     and on Depop a relist (a fresh copy posted, then the old listing deleted), only with
         *     `relistToRefresh`. eBay listings are not refreshed (eBay has no refresh that keeps
         *     watchers). Defaults (`every_72_hours`, no quiet window, relisting off) until saved.
         */
        ListingRefreshSettings: {
            /**
             * @description Whether Depop listings are refreshed by relisting them: Depop shows only a new listing
             *     as new, so Listora posts a fresh copy (same photos, text, price, category, and size),
             *     confirms it, and deletes the old one. Relisting resets the listing's likes and saves.
             *     Off until the seller turns it on; listings with an offer waiting are skipped.
             */
            relistToRefresh: boolean;
            cadence: components["schemas"]["RefreshCadence"];
            /**
             * Format: int32
             * @description Present with `custom`.
             */
            customHours?: number;
            quietWindow?: components["schemas"]["QuietWindow"];
            /** @description An IANA time zone name, for example `America/New_York`. */
            timeZone?: string;
        };
        /**
         * @description The setting, with the device's time zone. `customHours` is required with `custom`, and only
         *     allowed with it. A time zone the server does not know is `422 validation_failed`. Without
         *     `relistToRefresh`, the saved one stays (an app from before it keeps it as it was).
         */
        ListingRefreshSettingsReplace: {
            relistToRefresh?: boolean;
            cadence: components["schemas"]["KnownRefreshCadence"];
            /** Format: int32 */
            customHours?: number;
            quietWindow?: components["schemas"]["QuietWindow"];
            timeZone: string;
        };
        /**
         * @description An item's refresh: its own cadence when it has one (`cadence` absent: the account's), and the
         *     account's.
         */
        ItemRefresh: {
            cadence?: components["schemas"]["RefreshCadence"];
            /**
             * Format: int32
             * @description Present with the item's own `custom` cadence.
             */
            customHours?: number;
            accountCadence: components["schemas"]["RefreshCadence"];
            /** Format: int32 */
            accountCustomHours?: number;
        };
        /** @description The item's own cadence; without `cadence` the item follows the account's again. */
        ItemRefreshReplace: {
            cadence?: components["schemas"]["KnownRefreshCadence"];
            /** Format: int32 */
            customHours?: number;
        };
        /**
         * @description A `KnownListingRefreshState`, or a state added after this client was built, which clients
         *     show without a time.
         */
        ListingRefreshState: components["schemas"]["KnownListingRefreshState"];
        /**
         * @description `scheduled`: Listora refreshes it at `nextAt`. `off`: refreshing is off for it (its item's
         *     cadence or the account's, or a Depop listing while relisting is off). `unavailable`: Listora
         *     can't refresh it there (eBay, no linked marketplace session that works, or a Depop listing
         *     Listora didn't write, which it can't relist).
         * @enum {string}
         */
        KnownListingRefreshState: "scheduled" | "off" | "unavailable";
        /** @description A live listing's refresh, its next and its last. */
        ListingRefresh: {
            state: components["schemas"]["ListingRefreshState"];
            /** @description With `scheduled`; now or soon for a listing already due. */
            nextAt?: components["schemas"]["Timestamp"];
            /** @description When its last refresh was confirmed by the marketplace. */
            lastAt?: components["schemas"]["Timestamp"];
        };
        /**
         * @description A `KnownPriceDropRuleScope`, or a scope added after this client was built, which clients
         *     show by name.
         */
        PriceDropRuleScope: components["schemas"]["KnownPriceDropRuleScope"];
        /**
         * @description `item`: one item's own rule. `brand`: every item of the brand without a rule of its own.
         * @enum {string}
         */
        KnownPriceDropRuleScope: "item" | "brand";
        /**
         * @description A seller's price drop rule: each drop takes `percent` off the price of a live listing that
         *     went `afterDays` unsold (since it went live or its price last changed), never below
         *     `floor`, rounded down to whole dollars. An item's own rule wins over its brand's, also when
         *     it is off. No drop runs within a day of the rule taking effect (`armedAt`).
         */
        PriceDropRule: {
            id: components["schemas"]["Id"];
            scope: components["schemas"]["PriceDropRuleScope"];
            /** @description With `item`. */
            itemId?: components["schemas"]["Id"];
            /** @description With `item`, the item's SKU. */
            sku?: string;
            /** @description With `item`, the code the seller sees for the item, when it has one. */
            clientCode?: components["schemas"]["ClientCode"];
            /** @description With `item`, the item's title when it has one. */
            title?: string;
            /** @description With `brand`, as the seller wrote it. */
            brand?: string;
            /** Format: int32 */
            percent: number;
            /** Format: int32 */
            afterDays: number;
            /** @description The lowest price a drop sets. */
            floor: components["schemas"]["Money"];
            enabled: boolean;
            /** @description When the rule last took effect (made, changed, or turned on). */
            armedAt: components["schemas"]["Timestamp"];
            /**
             * Format: int32
             * @description The live listings it applies to now, on the marketplaces with price drops.
             */
            liveListings: number;
        };
        /**
         * @description A new rule, on, for one item (`itemId`) or a brand (`brand`), exactly one of them. A second
         *     rule for the same item or brand is `409 conflict`; an item not in the account is `404`.
         */
        PriceDropRuleCreate: {
            itemId?: components["schemas"]["Id"];
            brand?: string;
            /** Format: int32 */
            percent: number;
            /** Format: int32 */
            afterDays: number;
            floor: components["schemas"]["Money"];
        };
        /**
         * @description The rule's terms and its switch. Changing the terms, or turning it on, starts its day of
         *     notice again; turning it off stops its drops that have not been queued yet.
         */
        PriceDropRuleReplace: {
            /** Format: int32 */
            percent: number;
            /** Format: int32 */
            afterDays: number;
            floor: components["schemas"]["Money"];
            enabled: boolean;
        };
        /**
         * @description A `KnownPlannedPriceDropState`, or a state added after this client was built, which clients
         *     show without a time.
         */
        PlannedPriceDropState: components["schemas"]["KnownPlannedPriceDropState"];
        /**
         * @description `scheduled`: it drops to `nextPrice` at `at` (now for one due already, then within the daily
         *     cap's pace). `at_floor`: it is at the rule's lowest price. `last_failed`: its last price
         *     change failed; once it is retried and goes through, drops go on. `unavailable`: Listora can't
         *     change its price there (no linked marketplace session that works, or a read-only shop).
         * @enum {string}
         */
        KnownPlannedPriceDropState: "scheduled" | "at_floor" | "last_failed" | "unavailable";
        /** @description A live listing's next drop under the rule that applies to it, before it runs. */
        PlannedPriceDrop: {
            listingId: components["schemas"]["Id"];
            itemId: components["schemas"]["Id"];
            sku: string;
            /** @description The code the seller sees for the item, when it has one; `sku` is the system's own. */
            clientCode?: components["schemas"]["ClientCode"];
            title?: string;
            marketplace: components["schemas"]["Marketplace"];
            ruleId: components["schemas"]["Id"];
            /** @description Its price now. */
            price: components["schemas"]["Money"];
            state: components["schemas"]["PlannedPriceDropState"];
            /** @description With `scheduled`. */
            at?: components["schemas"]["Timestamp"];
            /** @description With `scheduled`, the price it drops to. */
            nextPrice?: components["schemas"]["Money"];
        };
        /**
         * @description The account's rules (item rules first, then brands by name) and every planned drop of a live
         *     listing under a rule that is on, soonest first. With `itemId`, only the rule that applies to
         *     that item (its own or its brand's) and its listings' drops.
         */
        PriceDrops: {
            rules: components["schemas"]["PriceDropRule"][];
            planned: components["schemas"]["PlannedPriceDrop"][];
        };
        /** @description The seller's own sales a default rests on. */
        PriceDropDefaultsBasis: {
            /** Format: int32 */
            sales: number;
            /**
             * Format: int32
             * @description Half of them sold within this many days.
             */
            medianDays: number;
            /** @description Present when they are the brand's sales, not all of them. */
            brand?: string;
        };
        /**
         * @description What a new rule starts from: `afterDays` from the seller's own days to sell over the last year
         *     (the brand's with three or more sales of it, else all of them, held to 7 to 90 days), else 21;
         *     `floor` from the item's own lowest price when it has one.
         */
        PriceDropDefaults: {
            /** Format: int32 */
            percent: number;
            /** Format: int32 */
            afterDays: number;
            floor?: components["schemas"]["Money"];
            basis?: components["schemas"]["PriceDropDefaultsBasis"];
        };
        /** @description Whether Pack check is on. It is off until the seller turns it on in Settings. */
        PackCheckSettings: {
            enabled: boolean;
        };
        PackCheckSettingsReplace: {
            enabled: boolean;
        };
        /** @description The label size item stickers are made in, in the app and on the website. */
        StickerSettings: {
            format: components["schemas"]["StickerFormat"];
            /**
             * @description Whether the seller chose it. False until then: `format` is the size a sticker is made in
             *     meanwhile.
             */
            chosen: boolean;
        };
        StickerSettingsReplace: {
            format: components["schemas"]["KnownStickerFormat"];
        };
        /** @description A `KnownStickerFormat`, or one added after this client was built. */
        StickerFormat: components["schemas"]["KnownStickerFormat"];
        /**
         * @description A label roll of 2.25 x 1.25 in, a label roll of 2.125 x 1 in, or a letter sheet of 30.
         * @enum {string}
         */
        KnownStickerFormat: "roll225x125" | "roll2125x1" | "sheet30";
        /** @description A `KnownLabelCarrier`, or one added after this client was built. */
        LabelCarrier: components["schemas"]["KnownLabelCarrier"];
        /**
         * @description The carrier the marketplace's order page names, or else the one a tracking number's shape
         *     names; `other` when it can't tell. `speedx` is one of the carriers a Vinted buyer picks.
         * @enum {string}
         */
        KnownLabelCarrier: "usps" | "ups" | "fedex" | "dhl" | "speedx" | "other";
        /** @description A `KnownLabelFormat`, or one added after this client was built. */
        LabelFormat: components["schemas"]["KnownLabelFormat"];
        /**
         * @description What the marketplace gives the seller to ship with: `label`, a shipping label to print, or
         *     `qr_code`, a code shown at the carrier's counter, which prints the label there (Vinted).
         * @enum {string}
         */
        KnownLabelFormat: "label" | "qr_code";
        /** @description A `KnownLabelSource`, or one added after this client was built. */
        LabelSource: components["schemas"]["KnownLabelSource"];
        /**
         * @description `marketplace`: read from the marketplace's own order page. `scan`: the seller scanned it
         *     onto the order after the photo check, because Listora had no label for it.
         * @enum {string}
         */
        KnownLabelSource: "marketplace" | "scan";
        /** @description A `KnownPackMatch`, or one added after this client was built. */
        PackMatch: components["schemas"]["KnownPackMatch"];
        /**
         * @description How Listora knew the label was this order's: `sticker` (the label and the item's sticker
         *     both match), `label` (the label's tracking number matches), `photo` (a label Listora
         *     didn't know, which the seller checked against the item's photo), or `pull` (the label's
         *     tracking number matches and every item of the order had been pulled from the shelf for it;
         *     only for a client that packs with `usePulls`), or `hand` (the seller marked it packed with
         *     one tap, `markSalePacked`: nothing was scanned).
         * @enum {string}
         */
        KnownPackMatch: "sticker" | "label" | "photo" | "pull" | "hand";
        /** @description Where the item is kept, for example shelf `B-12`. */
        PackLocation: {
            code: string;
            label?: string;
        };
        /** @description One item of the order. */
        PackItem: {
            itemId: components["schemas"]["Id"];
            sku: components["schemas"]["Sku"];
            /** @description The code the seller sees for the item, when it has one; `sku` is the system's own. */
            clientCode?: components["schemas"]["ClientCode"];
            title?: string;
            /** @description How Pack check names it, `black Shaka Wear tee, 2XL`. */
            description: string;
            sizeLabel?: string;
            location?: components["schemas"]["PackLocation"];
            /**
             * Format: uri
             * @description The item's cover photo, small; absent until a photo is processed.
             */
            thumbnailUrl?: string;
            /**
             * Format: uri
             * @description The item's cover photo, large, for the photo check.
             */
            photoUrl?: string;
            /**
             * @description When the item was pulled from the shelf for this order (`pullItem`). Absent while it is
             *     still on the shelf.
             */
            pulledAt?: components["schemas"]["Timestamp"];
        };
        /**
         * @description How far the order is pulled from the shelves: an order whose items are all pulled is ready
         *     to pack, and a client that says so packs it with its label alone
         *     (`PackOrderPack.usePulls`). `label` is the server's words; clients show it as given.
         */
        PackPulls: {
            /**
             * Format: int32
             * @description How many of the order's items are pulled.
             */
            pulled: number;
            /**
             * Format: int32
             * @description How many items the order has.
             */
            total: number;
            /** @description Every item is pulled. */
            ready: boolean;
            /** @description `Ready to pack`, or `1 of 3 pulled`. */
            label: string;
        };
        /** @description The order's shipping label. */
        PackLabel: {
            trackingNumber: string;
            carrier: components["schemas"]["LabelCarrier"];
            source: components["schemas"]["LabelSource"];
            /** @description Absent when the marketplace's order page doesn't say. */
            format?: components["schemas"]["LabelFormat"];
            /**
             * Format: uri
             * @description The label's file (a PDF) on the marketplace's own site, as its order page names it. The
             *     app downloads it through this iPhone's own session for the marketplace, never through
             *     Listora, and prints it with the order's item stickers, then records the print
             *     (`recordLabelPrint`). Absent when the marketplace names none: the seller prints the
             *     label on the marketplace (`PackOrder.labelPageUrl`).
             */
            fileUrl?: string;
            printed?: components["schemas"]["PackLabelPrint"];
        };
        /**
         * @description Listora printed this label already: printing it again warns first, since a second copy on
         *     another package ships one buyer two packages.
         */
        PackLabelPrint: {
            /** @description The last print. */
            printedAt: components["schemas"]["Timestamp"];
            /**
             * Format: int32
             * @description How many times Listora printed this label.
             */
            count: number;
            /** @description The server's words, `Label printed 12 minutes ago`. */
            label: string;
        };
        PackLabelPrintRecord: {
            /** @description The label the app printed (`PackLabel.trackingNumber`). */
            trackingNumber: string;
        };
        /** @description The order's package, once packed. */
        PackRecord: {
            packedAt: components["schemas"]["Timestamp"];
            /** @description The label that went on the package; empty for one packed by `hand`. */
            trackingNumber: string;
            matchedBy: components["schemas"]["PackMatch"];
            stickerSku?: components["schemas"]["Sku"];
            /**
             * @description The marketplace now shows another label for this order than the one packed (read after
             *     the seller packed it with a label Listora didn't know): check the package again.
             */
            labelMismatch: boolean;
            /**
             * Format: uri
             * @description The package photo, kept for a claim.
             */
            photoUrl?: string;
            photoAddedAt?: components["schemas"]["Timestamp"];
        };
        /**
         * @description One sale that still needs a package, as the to-ship list shows it: its items, the buyer's
         *     first name, its label, and whether it is packed. `labelStatus` and `packStatus` are the
         *     server's words; clients show them as given.
         */
        PackOrder: {
            saleId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            /** @description The marketplace's order number (for Mercari and Depop, the listing's id). */
            orderNumber?: string;
            soldAt: components["schemas"]["Timestamp"];
            shipBy?: components["schemas"]["Timestamp"];
            /** @description How Pack check names the order, `the black Shaka Wear tee, 2XL`. */
            description: string;
            /** @description Only the first name, from the marketplace's order page. */
            buyerFirstName?: string;
            items: components["schemas"]["PackItem"][];
            label?: components["schemas"]["PackLabel"];
            labelStatus: components["schemas"]["StatusDisplay"];
            /**
             * Format: uri
             * @description The order's own page on the marketplace, where the seller prints its label there when
             *     Listora can't (`PackLabel.fileUrl` absent). The app opens it as a plain link.
             */
            labelPageUrl?: string;
            /**
             * @description The server's words on how the marketplace has the order shipped, for information: Vinted's
             *     five business days to ship, the extra days the seller can ask the buyer for in Vinted, and
             *     a QR code shown at the carrier's counter instead of a printed label. Absent where there is
             *     nothing to say. Clients show it as given.
             */
            shippingNote?: string;
            /**
             * @description Absent while none of the order's items is pulled. Then `packStatus` says `Not packed`,
             *     as it did before pulls; once an item is pulled it says the same words as `pulls.label`.
             */
            pulls?: components["schemas"]["PackPulls"];
            pack?: components["schemas"]["PackRecord"];
            packStatus: components["schemas"]["StatusDisplay"];
        };
        PackOrderList: {
            /** @description Newest first; packed orders stay a day. */
            data: components["schemas"]["PackOrder"][];
            generatedAt: components["schemas"]["Timestamp"];
        };
        /** @description The label reads Listora asked for. */
        PackLabelRefresh: {
            /**
             * Format: int32
             * @description How many orders' labels will be read.
             */
            orders: number;
            /** @description Where the reads run on this account's iPhone; the app runs them. */
            marketplaces: components["schemas"]["Marketplace"][];
        };
        /** @description A `KnownPackScanVerdict`, or one added after this client was built. */
        PackScanVerdict: components["schemas"]["KnownPackScanVerdict"];
        /**
         * @description `match`: the label is the order being packed's. `found`: with no order chosen, the label's
         *     (or sticker's) order. `wrong_order`: the label is another order's. `already_packed`: the
         *     label went on a package already. `sticker_mismatch`: the sticker is another item's.
         *     `unknown_label`: no order has this label yet. `sticker_scanned`: a sticker where the label
         *     goes. `not_a_label`: not a tracking number. A verdict this client doesn't know: show
         *     `headline` and `detail`, and offer nothing.
         * @enum {string}
         */
        KnownPackScanVerdict: "match" | "found" | "wrong_order" | "already_packed" | "sticker_mismatch" | "unknown_label" | "sticker_scanned" | "not_a_label";
        /**
         * @description What a scan means for the package on the table, in the server's words. Only `canPack`
         *     lets the app offer Packed; only `canPhotoCheck` lets it offer the photo check of a label
         *     Listora doesn't know.
         */
        PackScan: {
            verdict: components["schemas"]["PackScanVerdict"];
            tone: components["schemas"]["StatusTone"];
            headline: string;
            detail: string;
            /** @description The scanned label's tracking number, when it can be one. */
            trackingNumber?: string;
            order?: components["schemas"]["PackOrder"];
            expectedOrder?: components["schemas"]["PackOrder"];
            packedOrder?: components["schemas"]["PackOrder"];
            canPack: boolean;
            canPhotoCheck: boolean;
        };
        PackOrderPack: {
            /** @description What the camera read from the shipping label, or the number the seller typed. */
            label: string;
            /** @description What the camera read from the item's sticker. */
            sticker?: string;
            /**
             * @description The seller compared the item with the order's photo and says this label, which Listora
             *     doesn't know, is this order's.
             */
            photoCheck?: boolean;
            /**
             * @description The client packs an order whose items were all pulled from the shelf with its label
             *     alone: the package is then recorded as matched by the pull (`matchedBy` `pull`). The
             *     label is checked exactly as without it: another order's, or one already on a package,
             *     is refused. Left out, the order is packed as before pulls existed.
             */
            usePulls?: boolean;
        };
        PackPhotoAdd: {
            /** @description A JPEG uploaded through an upload session. */
            uploadFileId: components["schemas"]["Id"];
        };
        /** @description A `KnownPullScanVerdict`, or one added after this client was built. */
        PullScanVerdict: components["schemas"]["KnownPullScanVerdict"];
        /**
         * @description `pulled`: the item sold and waits to ship, and this scan recorded it as off the shelf for
         *     its order. `to_pull`: it sold and waits to ship and is still on the shelf (`checkPull`
         *     only). `already_pulled`: it was pulled before. `put_back`: its pull was undone
         *     (`putBackItem`). `packed`: its order is packed already. `not_sold`: it has not sold.
         *     `shipped`: it shipped already. `canceled`: its sale was canceled, refunded, or returned.
         *     `not_waiting`: it sold, and Listora has no order of it that waits to ship. `bin_sticker`: a
         *     bin's sticker, not an item's. `unknown_code`: no item has this code. `off`: Pack check is
         *     off. Only `pulled` and `put_back` changed anything. A verdict this client doesn't know:
         *     show `headline` and `detail`, and offer nothing.
         * @enum {string}
         */
        KnownPullScanVerdict: "pulled" | "to_pull" | "already_pulled" | "put_back" | "packed" | "not_sold" | "shipped" | "canceled" | "not_waiting" | "bin_sticker" | "unknown_code" | "off";
        /**
         * @description What a scan at the shelf means, in the server's words: `headline` is the large plain line
         *     (`Sold on Depop on Dec 15. Ready to pack.`, `This one has not sold. Leave it on the
         *     shelf.`), `tone` its color (`success` for an item to take, `failed` for one to leave).
         *     Only `canPutBack` lets the app offer "Put it back" (`putBackItem`), and only `canPull` lets
         *     it offer to pull the item (`pullItem`).
         */
        PullScan: {
            verdict: components["schemas"]["PullScanVerdict"];
            tone: components["schemas"]["StatusTone"];
            headline: string;
            /** @description The smaller line under the headline, when there is more to say. */
            detail?: string;
            /** @description The item the code names, when it names one. */
            item?: components["schemas"]["PackItem"];
            /** @description The order the item is in, while that order still waits to ship. */
            order?: components["schemas"]["PackOrder"];
            canPull: boolean;
            canPutBack: boolean;
        };
        PullItemScan: {
            /** @description What the camera read from the item's sticker, or the code the seller typed. */
            code: string;
        };
        /**
         * @description One sold item of an order that waits to be packed, and the order it is for: still on the
         *     shelf in a bin's `items`, off it in `PullList.pulledItems` (`item.pulledAt` says when).
         */
        PullItem: {
            item: components["schemas"]["PackItem"];
            saleId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            soldAt: components["schemas"]["Timestamp"];
            /** @description The server's words, `Sold on Depop on Dec 15`. */
            sold: string;
            /**
             * Format: int32
             * @description How many items its order has.
             */
            orderItems: number;
            /**
             * Format: int32
             * @description How many of them are pulled already.
             */
            orderPulled: number;
        };
        /** @description One storage bin's items to pull, or the items in no bin. */
        PullBin: {
            /** @description The bin's code, `B-12`. Absent for the items in no bin. */
            code?: string;
            /** @description Where the bin is, `Garage shelf 3`, when the seller said. */
            label?: string;
            /** @description The server's words, `Bin B-12` or `Not in a bin`. */
            title: string;
            /** @description By the code on their sticker. */
            items: components["schemas"]["PullItem"][];
        };
        /**
         * @description The To pull list: the sold items still on the shelf, by bin in walking order, with the
         *     counts that go down as the seller scans, and the items already pulled, each of which can
         *     be put back. `summary` and `pulledSummary` are the server's words; clients show them as
         *     given.
         */
        PullList: {
            /** @description Whether Pack check is on. While it is off the list is empty. */
            enabled: boolean;
            /** @description The bins by their code as people read it (`B-2` before `B-12`), then the items in no bin. */
            bins: components["schemas"]["PullBin"][];
            /**
             * Format: int32
             * @description How many items are still on the shelf.
             */
            toPull: number;
            /**
             * Format: int32
             * @description How many items are pulled for orders that are not packed yet.
             */
            pulled: number;
            /**
             * Format: int32
             * @description How many orders wait with every item pulled.
             */
            readyOrders: number;
            /**
             * @description `3 items to pull from 2 bins`, `Everything is pulled. 2 orders are ready to pack.`, or,
             *     while Pack check is off, how to turn it on.
             */
            summary: string;
            /**
             * @description The items pulled for orders that are not packed yet, the one pulled last first: what
             *     is off the shelf. Each can be put back (`putBackItem`). Empty while nothing is pulled,
             *     and while Pack check is off.
             */
            pulledItems: components["schemas"]["PullItem"][];
            /**
             * @description The line over `pulledItems`: `2 items are off the shelf for their orders. Put one back
             *     if it should stay on the shelf.`, or `Nothing is pulled yet.`
             */
            pulledSummary: string;
            generatedAt: components["schemas"]["Timestamp"];
        };
        /** @description A `KnownActivitySource`, or one added after this client was built. */
        ActivitySource: components["schemas"]["KnownActivitySource"];
        /**
         * @description Who did it. `listora`: Listora's server (the operation engine, the sale intake, the
         *     auto-delist). `cloud_browser`: Listora's cloud browser. `iphone`: the seller's iPhone, in
         *     their own marketplace session. `you`: the seller. `marketplace`: the marketplace.
         * @enum {string}
         */
        KnownActivitySource: "listora" | "cloud_browser" | "iphone" | "you" | "marketplace";
        /** @description A `KnownActivityOutcome`, or one added after this client was built (shown as `info`). */
        ActivityOutcome: components["schemas"]["KnownActivityOutcome"];
        /**
         * @description How it went. `in_progress`: still running. `waiting`: waits for the seller. `info`: nothing
         *     to judge (a change, a sale, a cancellation).
         * @enum {string}
         */
        KnownActivityOutcome: "succeeded" | "failed" | "in_progress" | "waiting" | "info";
        /** @description A `KnownActivityKind`, or one added after this client was built. */
        ActivityKind: components["schemas"]["KnownActivityKind"];
        /**
         * @description Which record it comes from. `item`: an item change. `operation`: a step of a marketplace
         *     action. `browser_session`: one browser session in Listora's cloud browser or on the iPhone,
         *     with its steps. `sale_check`: a sale check, or a read of the seller's sold history. `order`:
         *     an order a marketplace reported or a check found. `sale`: a recorded sale. `delist`: the
         *     delist after a sale. `task`: a task for the seller. `package`: a package Pack check
         *     packed, or its photo.
         * @enum {string}
         */
        KnownActivityKind: "item" | "operation" | "browser_session" | "sale_check" | "order" | "sale" | "delist" | "task" | "package";
        /** @description One step of a browser session. */
        ActivityStep: {
            name: string;
            /**
             * Format: int64
             * @description How long it took; absent when the device did not say.
             */
            durationMs?: number;
        };
        /** @description What went wrong, as a code (for support) and in the seller's words. */
        ActivityError: {
            code: string;
            message: string;
        };
        /**
         * @description Where support finds more: the browser session's run id, which its log lines carry, whether
         *     it kept a redacted screenshot, and the sale check's record id.
         */
        ActivityReference: {
            runId?: components["schemas"]["Id"];
            saleCheckId?: components["schemas"]["Id"];
            screenshot: boolean;
        };
        /**
         * @description One thing that happened, from the record that keeps it (docs/features/activity.md):
         *     redacted, with no page content, typed values, or buyer data.
         */
        ActivityEntry: {
            /** @description `<kind>:<record id>`, stable. */
            id: string;
            at: components["schemas"]["Timestamp"];
            kind: components["schemas"]["ActivityKind"];
            source: components["schemas"]["ActivitySource"];
            outcome: components["schemas"]["ActivityOutcome"];
            marketplace?: components["schemas"]["Marketplace"];
            title: string;
            detail?: string;
            itemId?: components["schemas"]["Id"];
            listingId?: components["schemas"]["Id"];
            operationId?: components["schemas"]["Id"];
            saleId?: components["schemas"]["Id"];
            /** Format: int64 */
            durationMs?: number;
            steps?: components["schemas"]["ActivityStep"][];
            error?: components["schemas"]["ActivityError"];
            reference?: components["schemas"]["ActivityReference"];
            /**
             * Format: uri
             * @description A `package` entry's photo of the open package with its label, for a claim.
             */
            photoUrl?: string;
        };
        /** @description Newest first. */
        ActivityPage: {
            data: components["schemas"]["ActivityEntry"][];
            /** @description Present when there are older entries. */
            nextCursor?: string;
        };
        /** @description A `KnownSaleCheckRunKind`, or one added after this client was built. */
        SaleCheckRunKind: components["schemas"]["KnownSaleCheckRunKind"];
        /**
         * @description `scheduled`: a sale check, which hands new sold orders to the sale intake. `history`: a
         *     read-only read of the seller's sold history, which changes nothing.
         * @enum {string}
         */
        KnownSaleCheckRunKind: "scheduled" | "history";
        /** @description A `KnownActivityHost`, or one added after this client was built. */
        ActivityHost: components["schemas"]["KnownActivityHost"];
        /**
         * @description Where a check ran. `runner`: Listora's cloud browser. `phone`: the seller's iPhone.
         * @enum {string}
         */
        KnownActivityHost: "runner" | "phone";
        /** @description The sale check that saw a sale. */
        SaleCheckSummary: {
            id: components["schemas"]["Id"];
            kind: components["schemas"]["SaleCheckRunKind"];
            host: components["schemas"]["ActivityHost"];
            startedAt: components["schemas"]["Timestamp"];
            finishedAt?: components["schemas"]["Timestamp"];
            /** Format: int32 */
            ordersSeen?: number;
            /** Format: int32 */
            newOrders?: number;
            runId?: components["schemas"]["Id"];
        };
        /** @description A `KnownSaleDelistStatus`, or a value added after this client was built. */
        SaleDelistStatus: components["schemas"]["KnownSaleDelistStatus"];
        /**
         * @description An operation's status (`queued` to `canceled`) for a delist Listora runs, or a task's
         *     (`open`, `done`, `dismissed`) for one the seller does.
         * @enum {string}
         */
        KnownSaleDelistStatus: "queued" | "running" | "retrying" | "verifying" | "succeeded" | "failed" | "needs_user_action" | "canceled" | "open" | "done" | "dismissed";
        /** @description One delist the sale started on another marketplace, and how it ended. */
        SaleDelist: {
            itemId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            listingId?: components["schemas"]["Id"];
            operationId?: components["schemas"]["Id"];
            taskId?: components["schemas"]["Id"];
            status: components["schemas"]["SaleDelistStatus"];
            /** @description What happened, in the seller's words. */
            result: string;
            /** Format: int32 */
            attempts?: number;
            error?: components["schemas"]["ActivityError"];
            startedAt: components["schemas"]["Timestamp"];
            settledAt?: components["schemas"]["Timestamp"];
        };
        /**
         * @description Why a sale went the way it did: how Listora learned of it (which check saw it, where, and
         *     when), when it was recorded, each delist it started on the other marketplaces and how each
         *     ended, and the whole timeline.
         */
        SaleExplanation: {
            saleId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            externalOrderId?: string;
            soldAt: components["schemas"]["Timestamp"];
            recordedAt: components["schemas"]["Timestamp"];
            detectionSource: components["schemas"]["SaleDetectionSource"];
            /** @description How Listora learned of it, in the seller's words. */
            detection: string;
            check?: components["schemas"]["SaleCheckSummary"];
            reportedAt?: components["schemas"]["Timestamp"];
            delists: components["schemas"]["SaleDelist"][];
            /** @description The sale's timeline, newest first. */
            entries: components["schemas"]["ActivityEntry"][];
        };
        /** @description A `KnownSaleCheckHealth`, or one added after this client was built. */
        SaleCheckHealth: components["schemas"]["KnownSaleCheckHealth"];
        /**
         * @description Whether a connection's sale checks work. `failing`: the last checks failed. `overdue`: the
         *     check that was due has not run (on the phone: Listora was not opened there).
         * @enum {string}
         */
        KnownSaleCheckHealth: "healthy" | "failing" | "overdue";
        /**
         * @description An automation connection's sale checks: whether they work, when one last ran and last
         *     worked, when the next is due, and the last failure.
         */
        ConnectionSaleChecks: {
            health: components["schemas"]["SaleCheckHealth"];
            lastCheckedAt?: components["schemas"]["Timestamp"];
            lastSucceededAt?: components["schemas"]["Timestamp"];
            nextCheckAt: components["schemas"]["Timestamp"];
            lastError?: components["schemas"]["ActivityError"];
        };
        /** @description A `KnownListingImportStatus`, or a status added after this client was built. */
        ListingImportStatus: components["schemas"]["KnownListingImportStatus"];
        /**
         * @description `reading`: pages of the seller's listings are still being read. `importing`: reading is
         *     over and listings are still being turned into items. `finished`: every listing is settled
         *     (some may wait for the seller's answer).
         * @enum {string}
         */
        KnownListingImportStatus: "reading" | "importing" | "finished";
        ListingImportCounts: {
            /**
             * Format: int32
             * @description Listings for sale the import read.
             */
            read: number;
            /**
             * Format: int32
             * @description New items, each already listed on the marketplace.
             */
            imported: number;
            /**
             * Format: int32
             * @description Listings added to an item Listora already had.
             */
            merged: number;
            /**
             * Format: int32
             * @description Listings Listora already had.
             */
            alreadyListed: number;
            /**
             * Format: int32
             * @description Questions waiting for the seller.
             */
            needsYou: number;
            /**
             * Format: int32
             * @description Listings that could not be imported (importing again tries them again).
             */
            failed: number;
        };
        ListingImport: {
            id: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            status: components["schemas"]["ListingImportStatus"];
            runsOn: components["schemas"]["ExecutionLocation"];
            counts: components["schemas"]["ListingImportCounts"];
            /** @description Where it is, in the seller's words ("Reading your Depop listings on your iPhone... 48 so far"). */
            progress: string;
            /** @description What it did once reading is over, each kind by its count ("From Depop: 39 new items, 2 joined to items you have, 3 need your answer"). */
            summary?: string;
            /** @description Why reading stopped before the last page; the listings read before it still import. */
            stoppedReason?: string;
            startedAt: components["schemas"]["Timestamp"];
            finishedAt?: components["schemas"]["Timestamp"];
        };
        ListingImportMarketplace: {
            marketplace: components["schemas"]["Marketplace"];
            /** @description Whether an import can start now. */
            canStart: boolean;
            /** @description Why not, in the seller's words, when it can't. */
            unavailableReason?: string;
            latest?: components["schemas"]["ListingImport"];
        };
        ListingImports: {
            marketplaces: components["schemas"]["ListingImportMarketplace"][];
        };
        ListingImportStart: {
            marketplace: components["schemas"]["KnownMarketplace"];
        };
        /** @description A `KnownImportMatchReason`, or a reason added after this client was built. */
        ImportMatchReason: components["schemas"]["KnownImportMatchReason"];
        /**
         * @description Why the listing may be this item: `sku` (its SKU line names it), `photo_and_title`, `photo`
         *     (a photo alike), or `title` (the title alike).
         * @enum {string}
         */
        KnownImportMatchReason: "sku" | "photo_and_title" | "photo" | "title";
        ListingImportCandidate: {
            itemId: components["schemas"]["Id"];
            sku: string;
            /** @description The code the seller sees for the item, when it has one; `sku` is the system's own. */
            clientCode?: components["schemas"]["ClientCode"];
            title?: string;
            /** Format: uri */
            coverPhotoUrl?: string;
            reason: components["schemas"]["ImportMatchReason"];
            /** @description The reason in the seller's words ("A photo looks the same"). */
            why: string;
        };
        ListingImportQuestion: {
            id: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            externalListingId: string;
            /** Format: uri */
            externalUrl?: string;
            /** @description The listing's title (on Depop, the first line of its text). */
            title?: string;
            price?: components["schemas"]["Money"];
            /**
             * Format: uri
             * @description The listing's cover photo, on the marketplace's own image CDN.
             */
            photoUrl?: string;
            candidates: components["schemas"]["ListingImportCandidate"][];
        };
        ListingImportQuestions: {
            questions: components["schemas"]["ListingImportQuestion"][];
        };
        /** @enum {string} */
        ImportAnswerKind: "same_item" | "new_item" | "skip";
        ListingImportAnswer: {
            answer: components["schemas"]["ImportAnswerKind"];
            /** @description For `same_item`, the candidate it is. */
            itemId?: components["schemas"]["Id"];
        };
        /** @description An `KnownOfferAction`, or one added after this client was built. */
        OfferAction: components["schemas"]["KnownOfferAction"];
        /**
         * @description The seller's answer to an offer. `accept`: on Poshmark it sells the listing at once (the
         *     buyer paid when they offered); on Depop the buyer then buys at that price.
         *     `decline`: the offer ends. `counter`: the seller asks for another price (more than the
         *     offer, less than the listing's price), and the offer waits on the buyer.
         * @enum {string}
         */
        KnownOfferAction: "accept" | "decline" | "counter";
        /** @description What the seller gets for a price on the offer's marketplace, after its fees (an estimate from Listora's fee tables). */
        OfferQuote: {
            price: components["schemas"]["Money"];
            fees: components["schemas"]["Money"];
            net: components["schemas"]["Money"];
        };
        /** @description A `KnownOfferResponseStatus`, or one added after this client was built. */
        OfferResponseStatus: components["schemas"]["KnownOfferResponseStatus"];
        /**
         * @description `queued`: waiting for the seller's iPhone. `running`: the iPhone is answering it.
         *     `verifying`: it may have reached the marketplace, and Listora reads the offer to confirm.
         *     `succeeded`: a read of the offer shows the answer. `failed`: see `error`.
         * @enum {string}
         */
        KnownOfferResponseStatus: "queued" | "running" | "verifying" | "succeeded" | "failed";
        /**
         * @description The seller's answer to an offer. It is sent once, from the seller's iPhone, and is
         *     `succeeded` only when a read of the offer on the marketplace shows it; it is never sent
         *     again once it may have reached the marketplace.
         */
        OfferResponse: {
            id: components["schemas"]["Id"];
            action: components["schemas"]["OfferAction"];
            status: components["schemas"]["OfferResponseStatus"];
            /** @description For example "Accepting on your iPhone..." or "Accepted (confirmed by Poshmark)". */
            statusText: string;
            offerAmount: components["schemas"]["Money"];
            counter?: components["schemas"]["Money"];
            /** @description What the confirmation showed the seller would get after fees (zero for a decline). */
            net: components["schemas"]["Money"];
            error?: components["schemas"]["OfferResponseError"];
            createdAt: components["schemas"]["Timestamp"];
            finishedAt?: components["schemas"]["Timestamp"];
        };
        OfferResponseError: {
            code: string;
            message: string;
            /** @description Whether answering again from Listora can help (it never can once the answer may have reached the marketplace). */
            retryable: boolean;
        };
        /** @description An offer a buyer made on one of the seller's listings, as the seller's own session last read it. */
        Offer: {
            id: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            /** @description `pending` (waits on the seller), `accepted`, `declined`, `countered`, or `closed` (no longer shown waiting on the seller). */
            status: string;
            /** @description The buyer's offer (after a confirmed counter, the seller's price). */
            amount: components["schemas"]["Money"];
            listPrice?: components["schemas"]["Money"];
            listingTitle?: string;
            /** @description The buyer's public username on the marketplace, as the offer shows it. */
            buyerName?: string;
            /** @description How many listings the offer covers (a bundle), when more than one. */
            listingCount?: number;
            /** @description What the buyer pays for shipping under the offer, when it says. */
            shipping?: components["schemas"]["Money"];
            madeAt?: components["schemas"]["Timestamp"];
            expiresAt?: components["schemas"]["Timestamp"];
            /**
             * Format: uri
             * @description The offer's page on the marketplace (Open in Poshmark).
             */
            url?: string;
            /** @description The answers Listora can send now; empty while one is under way or once the offer no longer waits on the seller. */
            actions: components["schemas"]["OfferAction"][];
            /** @description What accepting does on this marketplace, in the seller's words. */
            acceptNote: string;
            /** @description What accepting gives the seller after fees. */
            accept: components["schemas"]["OfferQuote"];
            counterRange?: components["schemas"]["OfferCounterRange"];
            /** @description The newest answer from Listora, if any. */
            response?: components["schemas"]["OfferResponse"];
            firstSeenAt: components["schemas"]["Timestamp"];
            lastSeenAt: components["schemas"]["Timestamp"];
        };
        /** @description A counteroffer is more than `above` and, when `below` is present, less than it. */
        OfferCounterRange: {
            above: components["schemas"]["Money"];
            below?: components["schemas"]["Money"];
        };
        /**
         * @description The seller's confirmed answer. `offerAmount` is the offer's amount the confirmation showed:
         *     an offer the buyer changed since is `422 validation_failed`. `counter` is required for a
         *     counter and refused otherwise.
         */
        OfferAnswer: {
            action: components["schemas"]["KnownOfferAction"];
            offerAmount: components["schemas"]["Money"];
            counter?: components["schemas"]["Money"];
        };
        /**
         * @description When Listora last read the seller's offers on one marketplace, and how that went. Only
         *     marketplaces whose offer reads passed live are listed (docs/features/verified-features.md).
         *     A read that failed carries no error for the seller: it goes to the owner's alerts
         *     (docs/features/read-health.md).
         */
        OfferCheck: {
            marketplace: components["schemas"]["Marketplace"];
            /** @description `waiting` (a read waits for the iPhone), `ok`, or `failed` (the last read did not get through). */
            status: string;
            /** @description When a read last succeeded. */
            checkedAt?: components["schemas"]["Timestamp"];
        };
        OfferCheckList: {
            data: components["schemas"]["OfferCheck"][];
        };
        /** @description A `KnownSyncState`, or one added after this client was built. */
        SyncState: components["schemas"]["KnownSyncState"];
        /**
         * @description `syncing`: a read of the marketplace waits or runs (on the seller's iPhone, or in the cloud).
         *     `synced`: the last reads got through. `failed`: the last read didn't, or nothing is read
         *     until the seller links the marketplace again; `statusText` says what they can do, and
         *     otherwise syncing again tries again. `not_synced`: nothing was read yet.
         * @enum {string}
         */
        KnownSyncState: "syncing" | "synced" | "failed" | "not_synced";
        /**
         * @description One linked marketplace's sync: Listora's reads of its sales, the buyers' offers, and (once
         *     the seller imported them) its listings. A sync only reads; nothing changes on a marketplace.
         */
        SyncMarketplace: {
            marketplace: components["schemas"]["Marketplace"];
            state: components["schemas"]["SyncState"];
            /**
             * @description In the seller's words, without the marketplace's name: what it is doing while `syncing`
             *     ("Checking sales..."), what the last sync found ("52 sales found", "No new sales, 1 offer
             *     waiting"), or what it could not read ("Couldn't check sales. Sync again to try again."),
             *     with what the seller can do when they can fix it ("Signed out, so its sales aren't being
             *     checked. Link Depop again."). A fault of Listora's own is never named.
             */
            statusText: string;
            /** @description When a read of the marketplace last got through. */
            lastSyncedAt?: components["schemas"]["Timestamp"];
            /** @description Listora only reads this account (read-only connection); a sync reads it like any other. */
            readOnly: boolean;
        };
        /**
         * @description Each linked marketplace Listora reads by signing in, in marketplace order: also one that
         *     waits for the seller to link it again (`failed`, with when a read last got through).
         */
        SyncStatus: {
            data: components["schemas"]["SyncMarketplace"][];
        };
        /**
         * @description A `KnownMarketplaceFeature`, or one added after this client was built. Clients ignore a
         *     feature they do not know (they show nothing for it).
         */
        MarketplaceFeature: components["schemas"]["KnownMarketplaceFeature"];
        /**
         * @description `sales_history`: the seller's past sales read from the marketplace. `sale_checks`: new
         *     sales found by reading the marketplace (which start the delists elsewhere). `offers`: the
         *     buyers' offers read into Tasks. `offer_answers`: accepting, declining, or countering an
         *     offer from Listora. `listing_import`: importing the seller's existing listings.
         *     `listing_refresh`: refreshing live listings on a schedule. `revise`: editing a live
         *     listing's details from Listora (`reviseListing`). `market_comps`: the thrift scan's
         *     comparisons from the marketplace's public search, read on the iPhone logged out.
         *     `price_drops`: the seller's rules lowering a live listing's price after it went unsold a
         *     while, each drop a price change confirmed by a read-back.
         * @enum {string}
         */
        KnownMarketplaceFeature: "sales_history" | "sale_checks" | "offers" | "offer_answers" | "listing_import" | "listing_refresh" | "revise" | "market_comps" | "price_drops";
        MarketplaceFeatures: {
            marketplace: components["schemas"]["Marketplace"];
            /**
             * @description The features of this marketplace the account is shown: those that passed a live
             *     end-to-end test, or in Test mode every built one.
             */
            features: components["schemas"]["MarketplaceFeature"][];
            /**
             * @description In Test mode only: the features of `features` on only for the test (not verified). The
             *     app tags each "Testing".
             */
            testing?: components["schemas"]["MarketplaceFeature"][];
        };
        MarketplaceFeatureList: {
            data: components["schemas"]["MarketplaceFeatures"][];
            app?: components["schemas"]["AppFeatures"];
            testMode?: components["schemas"]["TestMode"];
        };
        /**
         * @description Listora's own features the account is shown, held to the same rule as a marketplace's:
         *     those that passed a live end-to-end test, or in Test mode every built one.
         */
        AppFeatures: {
            features: components["schemas"]["AppFeature"][];
            /** @description In Test mode only, the features of `features` on only for the test. */
            testing?: components["schemas"]["AppFeature"][];
        };
        /**
         * @description A `KnownAppFeature`, or one added after this client was built. Clients ignore a feature
         *     they do not know.
         */
        AppFeature: components["schemas"]["KnownAppFeature"];
        /**
         * @description `thrift_scan`: scanning items at the store for the Buy / Your call / Skip call.
         * @enum {string}
         */
        KnownAppFeature: "thrift_scan";
        /**
         * @description Test mode (docs/features/test-mode.md), present only for an account that may turn it on:
         *     the owner or an admin of the deployment owner's account. Off until turned on.
         */
        TestMode: {
            on: boolean;
        };
        TestModeReplace: {
            on: boolean;
        };
        /**
         * @description The household's own sales for sourcing (docs/features/thrift-scan.md). Every number is
         *     the seller's own sales; none is another seller's or the AI's.
         */
        SourcingKit: {
            /**
             * Format: int32
             * @description The kit's format (2 since the offline call). A client that does not know it ignores
             *     the kit.
             */
            version: number;
            generatedAt: components["schemas"]["Timestamp"];
            /**
             * Format: int32
             * @description Only sales from this many days back count.
             */
            windowDays: number;
            call: components["schemas"]["SourcingKitCall"];
            /**
             * @description Every brand group, then its category groups, then their size groups, each with at
             *     least one sale; ordered by brand key, then category, then size, the group without one
             *     first. A group missing here has no sales. Past `maxItems`, size groups go first, then
             *     category groups, the ones with the fewest sales first.
             */
            buckets: components["schemas"]["OwnSalesBucket"][];
            insights: components["schemas"]["SourcingInsights"];
        };
        /**
         * @description "What sells for you" (docs/features/thrift-scan.md, "Sourcing insights"): the household's
         *     brand and item type pairs that sell best and worst, by sell-through and days to sell, and
         *     the short "Look for" list for the bins. Always a brand with a category, never a brand alone:
         *     a brand's leggings and its jackets sell differently. Every number is the seller's own sales
         *     and stock; each list is empty without enough of them.
         */
        SourcingInsights: {
            /**
             * Format: int32
             * @description The sales with a brand and category the insights rest on.
             */
            soldCount: number;
            /**
             * Format: int32
             * @description Those of them with a known day count: the item was listed through Listora. An imported
             *     listing's date is when Listora read it, so it never counts.
             */
            daysToSellCount: number;
            /**
             * @description The best sellers whose median payout is worth buying for (`call.worthListing`), best
             *     first: the short list to look for at the bins.
             */
            lookFor: components["schemas"]["SourcingInsightGroup"][];
            /**
             * @description The pairs that sell best: at least half of them sold and a median under 90 days to
             *     sell where known; the highest sell-through first, then the fastest, then the most sold.
             */
            best: components["schemas"]["SourcingInsightGroup"][];
            /**
             * @description The pairs that sell worst: under half of them sold, or a median of 90 days or more to
             *     sell; the lowest sell-through first, then the slowest, then the most left unsold.
             */
            worst: components["schemas"]["SourcingInsightGroup"][];
        };
        /**
         * @description One brand and item type pair, from at least 3 of the household's items: sold in the
         *     window, or still in stock and added at least 30 days ago.
         */
        SourcingInsightGroup: {
            /** @description The brand as the household's items spell it most often. */
            brand: string;
            /** @description The brand's match key (`OwnSalesBucket.brandKey`). */
            brandKey: string;
            /** @description The canonical category path (`ItemDetails.category`), the item type. */
            category: string;
            /**
             * Format: int32
             * @description Items sold in the window (a bundle's items each count).
             */
            soldCount: number;
            /**
             * Format: int32
             * @description Items in stock (ready or listed) added at least 30 days ago, so given time to sell.
             */
            unsoldCount: number;
            /**
             * Format: int32
             * @description Every item of the pair in stock now (ready or listed), however new.
             */
            inStockCount: number;
            /**
             * Format: int32
             * @description `soldCount` over `soldCount` plus `unsoldCount`, in basis points.
             */
            sellThroughBasisPoints: number;
            /**
             * Format: int32
             * @description Whole days from the item's first listing through Listora to its sale, the median over
             *     the sales that have one. Absent with fewer than 2 such sales.
             */
            medianDaysToSell?: number;
            /**
             * @description The median of what the sales paid out after each marketplace's estimated fees, as the
             *     scan's call works payouts out; not eBay's, which are display only. An estimate. Absent
             *     without such sales.
             */
            medianPayout?: components["schemas"]["Money"];
        };
        /**
         * @description The call's thresholds, so the app makes the scan's history-only call with no signal by
         *     the same rule as the server (`offlineScanCall` in @listora/sourcing).
         */
        SourcingKitCall: {
            /** @description The least payout, after fees, worth buying for. */
            worthListing: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description Fewest of the household's own sales like it a range rests on.
             */
            minComparisons: number;
        };
        /**
         * @description One group of the household's sold items: a brand, or a brand and category, or a brand,
         *     category, and size.
         */
        OwnSalesBucket: {
            /** @description The brand as the seller's sold items spell it most often. */
            brand: string;
            /**
             * @description The brand's match key (`brandKey` in @listora/sourcing): lowercase, without accents,
             *     punctuation, or company words, its first word (two for a common one such as "old"):
             *     "levi" for "Levi's", "old navy" for "Old Navy". The app matches a tag's brand by it.
             */
            brandKey: string;
            /** @description The canonical category path (`ItemDetails.category`). Absent for the brand's group. */
            category?: string;
            /**
             * @description The size compared without case or spaces, letter sizes spelled short ("m" for
             *     "Medium"). Present only in a category's size groups.
             */
            sizeBucket?: string;
            /**
             * Format: int32
             * @description The account's items of the group in inventory and not sold (ready or listed).
             */
            unsoldCount: number;
            /** @description The marketplaces the group sold on, in `KnownMarketplace` order, never ranked. */
            marketplaces: components["schemas"]["OwnSalesOnMarketplace"][];
            forCall?: components["schemas"]["OwnSalesForCall"];
        };
        /** @description The group's sales on one marketplace. */
        OwnSalesOnMarketplace: {
            marketplace: components["schemas"]["Marketplace"];
            /**
             * Format: int32
             * @description Items sold (a bundle's items each count).
             */
            soldCount: number;
            /** @description The low quartile of what buyers paid per item. */
            low: components["schemas"]["Money"];
            median: components["schemas"]["Money"];
            /** @description The high quartile of what buyers paid per item. */
            high: components["schemas"]["Money"];
            /**
             * @description The median of each sale price less the marketplace's fees from its current fee table:
             *     what such a sale would pay out today. An estimate.
             */
            medianPayout: components["schemas"]["Money"];
            /** @description The fee table `medianPayout` comes from. */
            feeTableVersion: string;
            /**
             * @description True when these sales may be shown to the seller as their own but never feed a
             *     suggested price or a sourcing call (eBay's, until the eBay licence review).
             */
            displayOnly: boolean;
        };
        /**
         * @description The group's sales the scan's call may rest on (every marketplace's but eBay's, which are
         *     display only), with their payouts as the server's call works them out. Absent when the
         *     group has none.
         */
        OwnSalesForCall: {
            /** Format: int32 */
            soldCount: number;
            /** @description The low quartile of what buyers paid per item. */
            low: components["schemas"]["Money"];
            /** @description The high quartile of what buyers paid per item. */
            high: components["schemas"]["Money"];
            /**
             * @description The marketplace with the most of these sales (Depop on a tie), whose fees the payouts
             *     are after.
             */
            payoutMarketplace: components["schemas"]["Marketplace"];
            /**
             * @description What `low` pays out after that marketplace's estimated fees, calibrated by the
             *     account's actual fees there when there are enough. An estimate.
             */
            conservativePayout: components["schemas"]["Money"];
            /** @description What `high` pays out after those fees. An estimate. */
            optimisticPayout: components["schemas"]["Money"];
        };
        /**
         * @description Where the household sources, which the scan's call weighs each item's likely cost by:
         *     `bins`, an outlet that sells by the pound, at `binsPricePerPound` times the item's typical
         *     weight for its category; or `store`, a thrift store that prices each item, at
         *     `storeItemPrice` when the seller set one, else the typical shelf price for its category.
         *     Estimates; the real cost is known at the haul's checkout.
         */
        SourcingCost: {
            mode: components["schemas"]["SourcingMode"];
            /** @description The bins' price per pound (Listora's default $1.99), kept while at a store. */
            binsPricePerPound: components["schemas"]["Money"];
            /** @description The seller's own price for any item at a store; absent, the typical price by category. */
            storeItemPrice?: components["schemas"]["Money"];
            /** @description True when this is Listora's default, because the seller never saved their own. */
            isDefault: boolean;
        };
        /** @description Where the household sources; a price left out takes Listora's default. */
        SourcingCostReplace: {
            mode: components["schemas"]["KnownSourcingMode"];
            /** @description $0.10 to $20 a pound, in USD. */
            binsPricePerPound?: components["schemas"]["Money"];
            /** @description $0 to $1,000 an item, in USD. */
            storeItemPrice?: components["schemas"]["Money"];
        };
        /** @description A `KnownSourcingMode`, or one added after this client was built. */
        SourcingMode: components["schemas"]["KnownSourcingMode"];
        /**
         * @description `bins`: an outlet that sells by the pound. `store`: a thrift store that prices each item.
         * @enum {string}
         */
        KnownSourcingMode: "bins" | "store";
        SourcingRunCreate: {
            /** @description Where the seller is, as they name it ("Goodwill Outlet on 5th"). */
            place?: string;
        };
        /** @description One trip to a store, scanning items to buy (docs/features/thrift-scan.md). */
        SourcingRun: {
            id: components["schemas"]["Id"];
            place?: string;
            startedAt: components["schemas"]["Timestamp"];
            /** @description When the run ended; absent while it goes on. */
            endedAt?: components["schemas"]["Timestamp"];
            /**
             * Format: int32
             * @description Items scanned in the run.
             */
            scanCount: number;
            /**
             * Format: int32
             * @description Scanned items the seller kept.
             */
            keptCount: number;
            /** @description When the seller checked the run out (`checkoutSourcingRun`); absent until then. */
            checkedOutAt?: components["schemas"]["Timestamp"];
            /** @description The haul the run's kept items became at checkout (docs/features/hauls.md). */
            haulId?: components["schemas"]["Id"];
            /**
             * Format: int32
             * @description The miles driven for the trip, when the seller gave them at checkout.
             */
            miles?: number;
        };
        /**
         * @description What the seller paid at the register for the items they kept. The run's kept items become
         *     one haul of `total` for `itemCount` items, each costing its share.
         */
        SourcingRunCheckout: {
            /** @description What the whole haul cost. */
            total: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description How many items the haul had: the kept items by default, more when an item was bought
             *     without a scan. Never fewer than the kept items, which the haul grows to.
             */
            itemCount: number;
            /**
             * @description The scans the seller kept on the phone, in the order kept. One whose item the app has
             *     not sent yet (`keepScan`) is kept now, so a slow upload never leaves an item out of the
             *     haul; the app's later `keepScan` answers that item. Scans the server already kept join
             *     the haul too, whether listed or not.
             */
            keptScanIds: components["schemas"]["Id"][];
            /** @description Where the haul was bought, when the run has no place yet or it changed. */
            place?: string;
            /**
             * Format: date
             * @description The seller's date of the trip; the run's start date (UTC) when absent.
             */
            purchaseDate?: string;
            /**
             * Format: int32
             * @description The miles driven for the trip, if the seller logs them. More than 0 is also recorded as
             *     the trip's mileage expense (docs/features/expenses.md).
             */
            miles?: number;
            /** @description Other money spent on the trip (parking, an entry fee), each recorded as an expense of the trip's day. */
            otherSpend?: components["schemas"]["SourcingSpend"][];
        };
        /**
         * @description The run at a glance: what was scanned and kept, what the kept items might resell for, and
         *     once checked out, what the haul cost and the estimated profit. Every resale number is an
         *     estimate from each kept scan's call (its range and its payout after fees), never a sale.
         */
        SourcingRunSummary: {
            run: components["schemas"]["SourcingRun"];
            /**
             * Format: int32
             * @description The run's kept items that are still in Listora.
             */
            keptItems: number;
            estimate?: components["schemas"]["SourcingRunEstimate"];
            /** @description The haul the run became; absent until checkout. */
            haul?: components["schemas"]["Haul"];
            profitEstimate?: components["schemas"]["SourcingRunProfit"];
        };
        /**
         * @description The kept items' estimated resale: the sums of their scans' price ranges and of what those
         *     pay out after the marketplace's fees. Absent when no kept item had a range.
         */
        SourcingRunEstimate: {
            /**
             * Format: int32
             * @description The kept items with a range, which the sums cover.
             */
            itemCount: number;
            resaleLow: components["schemas"]["Money"];
            resaleHigh: components["schemas"]["Money"];
            /** @description What `resaleLow` pays out after each item's marketplace fees, an estimate. */
            payoutLow: components["schemas"]["Money"];
            payoutHigh: components["schemas"]["Money"];
            /** @description What the ranges rest on ("2 from your own sales, 5 from the AI estimate"). */
            basedOn: string;
            /**
             * @description Shown with the numbers, always: "Estimated", and when any range is the AI's, "Estimated
             *     - includes the AI estimate, not based on sold listings".
             */
            label: string;
        };
        /**
         * @description The haul's estimated profit: the kept items' estimated payout less what the whole haul
         *     cost. Only once the haul's total is known (checkout); an estimate, never a sale.
         */
        SourcingRunProfit: {
            low: components["schemas"]["Money"];
            high: components["schemas"]["Money"];
            /** @description Shown with it ("Estimated, after fees"). */
            label: string;
        };
        ScanCreate: {
            runId: components["schemas"]["Id"];
            /** @description The item as the seller holds it, then an optional close-up of its tag. */
            images: components["schemas"]["ScanImage"][];
            /** @description What the seller said about the item, as text ("medium, small stain"). */
            note?: string;
            /** @description The lines of text the phone read on the tag, in reading order. */
            tagText?: string[];
            /** @description An earlier scan of the same item in the run that this one replaces. */
            replacesScanId?: components["schemas"]["Id"];
        };
        ScanImage: {
            role: components["schemas"]["KnownScanImageRole"];
            /**
             * @description The JPEG, base64-encoded: at most 1600 pixels on its long side and 350 KB (the app
             *     sends 1024 pixels). Never stored; sent to the AI and dropped.
             */
            jpegBase64: string;
        };
        /** @description A `KnownScanImageRole`; requests hold to the known values. */
        ScanImageRole: components["schemas"]["KnownScanImageRole"];
        /**
         * @description `item`: the item as the seller holds it. `tag`: a close-up of its tag.
         * @enum {string}
         */
        KnownScanImageRole: "item" | "tag";
        /**
         * @description One item scanned at the store: what it is, the household's own sales like it, the AI's
         *     estimate, and the call. Every price is a range with its source; "sold" appears only next
         *     to the seller's own sales. The prices and the call wait for what they rest on (`pricing`):
         *     while `pricing.status` is `checking`, the scan says what the item is and holds every price
         *     (no `aiEstimate`, `retail`, `research`, or `ownSales`, comparisons without their numbers)
         *     and its call is `checking`.
         */
        ItemScan: {
            id: components["schemas"]["Id"];
            runId: components["schemas"]["Id"];
            createdAt: components["schemas"]["Timestamp"];
            identity: components["schemas"]["ScanIdentity"];
            aiEstimate?: components["schemas"]["ScanAiEstimate"];
            flags: components["schemas"]["ScanFlags"];
            retail?: components["schemas"]["ScanRetail"];
            trend?: components["schemas"]["ScanTrend"];
            research?: components["schemas"]["ScanResearch"];
            /**
             * @description The household's own sales of items like it, per marketplace in `KnownMarketplace`
             *     order, never ranked: each marketplace with at least two that match its brand. Empty
             *     without a brand or such sales.
             */
            ownSales: components["schemas"]["ScanOwnSales"][];
            call: components["schemas"]["ScanCall"];
            pricing?: components["schemas"]["ScanPricing"];
            /**
             * @description What the prices rest on, in short plain lines, once they are in: the household's own
             *     sales like it, sold listings elsewhere (only with real sold data), what listings ask now
             *     (said to be asks), the original retail price, the brand's pulse, and any source that
             *     could not be checked. Every line comes from the scan's own data. Empty while checking.
             */
            realityCheck?: components["schemas"]["ScanRealityLine"][];
            /** @description The words a buyer would search to find items like it. */
            searchWords: string;
            /**
             * @description Each marketplace's comparisons, in `KnownMarketplace` order, where they are on for the
             *     account (`market_comps`): listings like the item in the marketplace's public search,
             *     read on the seller's iPhone logged out. Absent where none are on.
             */
            comparisons?: components["schemas"]["ScanComparison"][];
            /**
             * @description Searches the seller opens in their own browser to look at prices themselves, Depop
             *     first. Listora never fetches or reads these pages.
             */
            researchLinks: components["schemas"]["ResearchLink"][];
            decision: components["schemas"]["ScanDecision"];
            /** @description The item the scan was kept as. */
            itemId?: components["schemas"]["Id"];
        };
        /** @description What the AI read the item as; each detail absent when it could not tell. */
        ScanIdentity: {
            /** @description A short name of the item ("black high-rise straight jeans"). */
            item: string;
            brand?: string;
            /** @description The canonical category path (`ItemDetails.category`). */
            category?: string;
            department?: string;
            sizeLabel?: string;
            condition?: components["schemas"]["ItemCondition"];
            /** @description The exact model or line ("501"), only when printed or unmistakable. */
            model?: string;
            styleNumber?: string;
            /** @description "current", or "vintage 1990s", where that changes what the item is. */
            era?: string;
            /** @description The main material, as the tag or the item shows it ("wool"), when sure. */
            material?: string;
            /** @description A style or era buyers search by ("Y2K", "gorpcore"), the AI's read. */
            style?: string;
            /** @description How sure the AI is of the brand and item together. */
            confidence: components["schemas"]["Confidence"];
        };
        /**
         * @description One marketplace's comparisons for the scanned item (docs/features/thrift-scan.md,
         *     "Marketplace comparisons"): listings of the same brand and item type (and the model and size
         *     where the scan read them) in the marketplace's public search, read on the seller's iPhone in
         *     a web view that holds no account. Depop and Vinted show a visitor no sold listings, so their
         *     prices are asking prices (`asking`), always labeled so, and the household's own sales
         *     (`ownSales`) are the sold side; eBay, Poshmark, and Mercari show their sold listings, so their rows have what
         *     close matches sold for (`sold`) as well. While `status` is `checking`, the phone reads `read` and answers it with
         *     `saveScanComparison`.
         */
        ScanComparison: {
            marketplace: components["schemas"]["Marketplace"];
            status: components["schemas"]["ScanComparisonStatus"];
            /**
             * @description The row in words: "Depop: asking $25-$40, 12 like it for sale", "eBay: sold $18-$30, 9
             *     like it in the last 14 days", "Checking Depop...",
             *     "Not enough similar listings on Depop", "Depop prices paused today", "Not checked: Depop
             *     limit for this hour", "Couldn't check Depop".
             */
            label: string;
            read?: components["schemas"]["ScanComparisonRead"];
            asking?: components["schemas"]["ScanAskingPrices"];
            sold?: components["schemas"]["ScanSoldPrices"];
            /**
             * Format: int32
             * @description Listings for sale in the marketplace's search for the item, by its own count.
             */
            supply?: number;
            demand?: components["schemas"]["ScanDemand"];
            /** @description The numbers are a read of the same search from the last 24 hours. */
            cached?: boolean;
        };
        /** @description A `KnownScanComparisonStatus`, or one added after this client was built (shown by `label`). */
        ScanComparisonStatus: components["schemas"]["KnownScanComparisonStatus"];
        /**
         * @description `checking`: the phone reads it now (`read`). `read`: the numbers came in. `not_enough`: too
         *     few similar listings to show, or nothing to search for (no brand or item type). `paused`:
         *     the marketplace showed a check or asked to slow down, so its comparisons wait (for the day,
         *     or an hour). `limit`: this hour's or day's reads are used up. `failed`: the read did not go
         *     through.
         * @enum {string}
         */
        KnownScanComparisonStatus: "checking" | "read" | "not_enough" | "paused" | "limit" | "failed";
        /** @description What the phone reads, passed to the phone runtime's comparison reader as it is. */
        ScanComparisonRead: {
            id: components["schemas"]["Id"];
            input: {
                [key: string]: unknown;
            };
        };
        /** @description What similar listings for sale ask; never what anything sold for. */
        ScanAskingPrices: {
            /** Format: int32 */
            count: number;
            /** @description The low quartile of the asking prices. */
            low: components["schemas"]["Money"];
            median: components["schemas"]["Money"];
            high: components["schemas"]["Money"];
            /** @description Shown with them, always ("Asking prices - not sold listings"). */
            label: string;
        };
        /**
         * @description What similar listings sold for in a marketplace's public search (eBay's, Poshmark's,
         *     Mercari's): other sellers' real sales, never the household's own.
         */
        ScanSoldPrices: {
            /** Format: int32 */
            count: number;
            /** @description The low quartile of the sold prices. */
            low: components["schemas"]["Money"];
            median: components["schemas"]["Money"];
            high: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description How many days back the oldest of them sold, where the marketplace dates them.
             */
            windowDays?: number;
            /** @description Shown with them, always ("Sold listings on eBay"). */
            label: string;
        };
        /**
         * @description How the item sells against the competition: on a marketplace that shows sold listings, its
         *     own sold pace (eBay: how many its search sold lately against how many it has for sale now;
         *     Poshmark: how many close matches sold in the last weeks, by their sold dates; Mercari: how
         *     many of its latest sales were in the last 30 days); elsewhere the
         *     household's own recent sales like it against what the marketplace has for sale now. `label`
         *     only when the numbers say so.
         */
        ScanDemand: {
            demand: components["schemas"]["ScanDemandKind"];
            label?: string;
            basedOn: string;
        };
        /** @description A `KnownScanDemandKind`, or one added after this client was built. */
        ScanDemandKind: components["schemas"]["KnownScanDemandKind"];
        /** @enum {string} */
        KnownScanDemandKind: "strong" | "steady" | "crowded" | "unknown";
        /**
         * @description The phone's comparison read: numbers only, never a listing, a seller, or a photo.
         *     `check`: the marketplace showed a bot check or CAPTCHA (never passed); `rate_limited`: it
         *     asked to slow down; `failed`: the read did not go through.
         */
        ScanComparisonAnswer: {
            outcome: components["schemas"]["ScanComparisonOutcome"];
            stats?: components["schemas"]["ScanComparisonStats"];
            /**
             * Format: int32
             * @description Listings for sale in the whole search, as the marketplace counts them.
             */
            forSaleTotal?: number;
            /**
             * Format: int32
             * @description Sold listings in the marketplace's sold window, where it shows a visitor sold listings:
             *     eBay's whole sold search over its last 90 days, as eBay counts them; Mercari's latest
             *     sold results read (`stats.read.sold`) that sold in the last 30 days. Absent for
             *     Poshmark, whose sold search counts every sale it ever had.
             */
            soldTotal?: number;
            /** Format: int32 */
            ms: number;
            /** @description Why a read did not go through, for the server's log; never page text. */
            message?: string;
        };
        /** @description A `KnownScanComparisonOutcome`; requests hold to the known values. */
        ScanComparisonOutcome: components["schemas"]["KnownScanComparisonOutcome"];
        /** @enum {string} */
        KnownScanComparisonOutcome: "read" | "check" | "rate_limited" | "failed";
        ScanComparisonStats: {
            /**
             * @description How closely the counted listings match; absent when none matched.
             * @enum {string}
             */
            level?: "model_and_size" | "model" | "type_and_size" | "type";
            forSale?: components["schemas"]["ScanPriceQuartiles"];
            sold?: components["schemas"]["ScanPriceQuartiles"];
            read: {
                /** Format: int32 */
                sold: number;
                /** Format: int32 */
                forSale: number;
            };
        };
        ScanPriceQuartiles: {
            /** Format: int32 */
            count: number;
            /** Format: int32 */
            lowCents: number;
            /** Format: int32 */
            medianCents: number;
            /** Format: int32 */
            highCents: number;
            /**
             * Format: int32
             * @description How many days back the oldest sold one sold, where the marketplace dates them.
             */
            windowDays?: number;
        };
        /**
         * @description The AI's guess of what a buyer would pay on Depop; never sold data. For a read that named a
         *     brand it is scaled by what the household's own items went for against what they asked (the
         *     call's `calibrated` signal says so), since the AI prices a named brand like its listings ask.
         *     Scans made before the calibration show the AI's own numbers.
         */
        ScanAiEstimate: {
            /** @description Shown with it, always ("AI estimate - not based on sold listings"). */
            label: string;
            low: components["schemas"]["Money"];
            mid: components["schemas"]["Money"];
            high: components["schemas"]["Money"];
        };
        /** @description What the AI saw that keeps an item from being a Buy whatever its price. */
        ScanFlags: {
            visibleDamage: boolean;
            lotOrBundle: boolean;
            /** @description A brand often faked whose authenticity the images cannot show. */
            counterfeitProne: boolean;
        };
        /** @description The household's own sales like the item on one marketplace. */
        ScanOwnSales: {
            marketplace: components["schemas"]["Marketplace"];
            /** @description "Your Lululemon sales on Depop (last 365 days)". */
            label: string;
            /** Format: int32 */
            soldCount: number;
            /** @description The low quartile of what buyers paid. */
            low: components["schemas"]["Money"];
            median: components["schemas"]["Money"];
            /** @description The high quartile of what buyers paid. */
            high: components["schemas"]["Money"];
            /** @description True when shown but never feeding the call (eBay's, until its licence review). */
            displayOnly: boolean;
        };
        /**
         * @description Buy, Your call, or Skip: whether the item pays out at least the worth-listing amount after
         *     the marketplace's fees, and for a Buy over the item's likely cost where the household
         *     sources too (`sourcing`). A Buy needs no flag and, at any confidence, an estimate some other source backs (an
         *     unsure read of a clearly valuable item is still a Buy). Always shown with its confidence
         *     and `basedOn`.
         */
        ScanCall: {
            call: components["schemas"]["ScanCallKind"];
            /**
             * @description The call as the card's headline says it: "Grab" (`buy`), "Maybe" (`your_call`),
             *     "Leave" (`skip`), or "Checking prices" while the prices wait (`checking`).
             */
            label: string;
            /**
             * @description The headline's one-line why, from the payouts against the worth-listing amount and any
             *     flag ("Even its low end pays out $11 after fees, over your $8"). Absent while checking.
             */
            why?: string;
            confidence: components["schemas"]["ScanConfidence"];
            basis: components["schemas"]["ScanBasis"];
            /** @description What the call rests on, as the seller reads it ("Your 5 sales like it"). */
            basedOn: string;
            /** @description The low end of the price range the call rests on. */
            low?: components["schemas"]["Money"];
            /** @description The high end of that range. */
            high?: components["schemas"]["Money"];
            /** @description What the range's low end pays out after fees, an estimate; absent with no range. */
            conservativePayout?: components["schemas"]["Money"];
            /** @description What the range's high end pays out after fees, an estimate. */
            optimisticPayout?: components["schemas"]["Money"];
            /** @description The marketplace whose fees the payouts are after. */
            payoutMarketplace?: components["schemas"]["Marketplace"];
            /** @description The least payout worth buying for. */
            worthListing: components["schemas"]["Money"];
            prices?: components["schemas"]["ScanPrices"];
            sourcing?: components["schemas"]["ScanSourcing"];
            /**
             * @description What else the call weighed, each with what it rests on: the retail price, new with
             *     tags, how the brand resells on the web, the household's own sales trend, the style.
             *     The first is the three `prices` (kind `prices`) when there are any, for a client built
             *     before `prices`; a client that shows `prices` leaves that signal out.
             */
            signals: components["schemas"]["ScanSignal"][];
        };
        /**
         * @description What the item likely costs where the household sources (`getSourcingCost`), which a Buy's
         *     low end must pay out over on top of the worth-listing amount.
         */
        ScanSourcing: {
            /** @description An estimate, from the item's category. */
            cost: components["schemas"]["Money"];
            mode: components["schemas"]["SourcingMode"];
            /** @description As the card says it ("Bins cost about $1.49"). */
            label: string;
            /** @description What it rests on ("About 0.75 lb for a dress, at your $1.99 a pound"). */
            basedOn: string;
        };
        /** @description A `KnownScanCallKind`, or one added after this client was built (shown by `label`). */
        ScanCallKind: components["schemas"]["KnownScanCallKind"];
        /**
         * @description `buy`, `your_call` (the seller decides), or `skip`; `checking` while the prices wait for
         *     what they rest on (`ItemScan.pricing`), with no range, payouts, or prices, and its
         *     `confidence` the read's (how sure the identification is).
         * @enum {string}
         */
        KnownScanCallKind: "buy" | "your_call" | "skip" | "checking";
        /**
         * @description Whether the scan's prices and call are in (docs/features/thrift-scan.md, "Prices after the
         *     facts"). They wait for the household's own sales, the web research with the brand's pulse,
         *     and each marketplace comparison that is on, up to about 15 seconds after the read
         *     (`waitUntil`); then they show from what came back, naming what is `missing`.
         */
        ScanPricing: {
            status: components["schemas"]["ScanPricingStatus"];
            /**
             * @description The card's quiet progress line while checking ("Checking prices: the web, Depop"), or
             *     what the prices rest on once ready.
             */
            label: string;
            /** @description The sources still being checked, while `checking`. */
            waitingOn?: components["schemas"]["ScanPricingSource"][];
            /** @description The sources the prices could not wait for or check, once `ready`. */
            missing?: components["schemas"]["ScanMissingSource"][];
            /** @description When the prices stop waiting and show from what came back. */
            waitUntil?: components["schemas"]["Timestamp"];
        };
        /** @description A `KnownScanPricingStatus`, or one added after this client was built. */
        ScanPricingStatus: components["schemas"]["KnownScanPricingStatus"];
        /**
         * @description `checking` while the prices wait; `ready` once they show.
         * @enum {string}
         */
        KnownScanPricingStatus: "checking" | "ready";
        /** @description A `KnownScanPricingSource`, or one added after this client was built. */
        ScanPricingSource: components["schemas"]["KnownScanPricingSource"];
        /**
         * @description `web`: the web research and the brand pulse; a marketplace: its comparisons.
         * @enum {string}
         */
        KnownScanPricingSource: "web" | "ebay" | "depop" | "poshmark" | "mercari" | "vinted";
        ScanMissingSource: {
            source: components["schemas"]["ScanPricingSource"];
            /**
             * @description As the card says it: "Couldn't check the web in time", "Couldn't check Depop", "Depop
             *     prices paused today".
             */
            label: string;
        };
        ScanRealityLine: {
            kind: components["schemas"]["ScanRealityKind"];
            text: string;
        };
        /** @description A `KnownScanRealityKind`, or one added after this client was built (shown by its text). */
        ScanRealityKind: components["schemas"]["KnownScanRealityKind"];
        /**
         * @description `own_sales`: the household's own sales like it. `market_sold`: a marketplace's sold
         *     listings of close matches. `asking`: what listings like it ask now (never sold prices). `retail`: the
         *     original retail price. `web`: what the web's listings ask (never sold prices).
         *     `brand_pulse`: what the wider web says of the brand. `cost`: what the item likely costs
         *     where the household sources. `missing`: a source not checked.
         * @enum {string}
         */
        KnownScanRealityKind: "own_sales" | "market_sold" | "asking" | "retail" | "web" | "brand_pulse" | "cost" | "missing";
        /** @description A `KnownScanConfidence`, or one added after this client was built. */
        ScanConfidence: components["schemas"]["KnownScanConfidence"];
        /** @enum {string} */
        KnownScanConfidence: "high" | "medium" | "low";
        /** @description A `KnownScanBasis`, or one added after this client was built (shown by `basedOn`). */
        ScanBasis: components["schemas"]["KnownScanBasis"];
        /**
         * @description `own_history`: the household's own sales like it. `market_sold`: what close matches sold for
         *     in a marketplace's public search (eBay's, Poshmark's, or Mercari's sold listings,
         *     `comparisons`), when the household's own sales are too few. `web_info`: what web pages say
         *     such items resell for (the research, with its sites), never a high-confidence call.
         *     `ai_estimate`: the AI's estimate, never high confidence, and never a Buy when no other
         *     source backs it. `none`: nothing to go on.
         * @enum {string}
         */
        KnownScanBasis: "own_history" | "market_sold" | "web_info" | "ai_estimate" | "none";
        /** @description A `KnownScanDecision`, or one added after this client was built. */
        ScanDecision: components["schemas"]["KnownScanDecision"];
        /**
         * @description `undecided` until the seller keeps it (`kept`), a later scan of the same item replaces it
         *     (`replaced`), or its run ends without it (`skipped`).
         * @enum {string}
         */
        KnownScanDecision: "undecided" | "kept" | "skipped" | "replaced";
        ScanSignal: {
            kind: components["schemas"]["ScanSignalKind"];
            /** @description As the card shows it ("Retail about $139", "Trending up", "Y2K"). */
            label: string;
            /** @description What it rests on, as the seller reads it. */
            basedOn: string;
        };
        /** @description A `KnownScanSignalKind`, or one added after this client was built (shown by its label). */
        ScanSignalKind: components["schemas"]["KnownScanSignalKind"];
        /**
         * @description `missing`: a source the prices could not wait for or could not check (the web, a
         *     marketplace), named so the seller knows what the prices lack.
         *     `retail`: the original retail price, off a tag or from the web. `new_with_tags`: the tags
         *     are still on. `web_resale`: how the brand resells, by web pages. `trend`: the household's
         *     own sales of items like it coming faster or slower. `style`: the AI's read of the style.
         *     `asking`: what similar listings ask on a marketplace (never sold prices). `demand`: the
         *     household's recent sales against the marketplace's supply. `unsold`: the household already
         *     has items like it in inventory, not sold (it never moves the call). `brand_pulse`: what
         *     the wider web says of the brand (in demand, steady, or slow, with why and what asks more),
         *     by web pages (it never moves the call). `calibrated`: the AI
         *     estimate and the web's asking prices were scaled by what the household's own items went for
         *     against what they asked. `prices`: the three prices (`ScanCall.prices`) for a client
         *     built before them. `cost`: what the item likely costs where the household sources
         *     (`ScanCall.sourcing`).
         * @enum {string}
         */
        KnownScanSignalKind: "retail" | "new_with_tags" | "web_resale" | "brand_pulse" | "trend" | "style" | "asking" | "demand" | "unsold" | "calibrated" | "prices" | "missing" | "cost";
        /**
         * @description The item's original retail price, with where it came from: one model's price (`low` equals
         *     `high`), or, when the scan could not pin the exact model, the range across the likely
         *     `models`.
         */
        ScanRetail: {
            low: components["schemas"]["Money"];
            high: components["schemas"]["Money"];
            /** @description The models the price covers. */
            models?: string[];
            source: components["schemas"]["ScanRetailSource"];
            /** @description The site that states it, for a web price ("levi.com"). */
            site?: string;
            /** Format: uri */
            url?: string;
            /** @description "Retail $68 on the tag", "Retail about $98", or "Retail $59-$98 across 501, 505, 550". */
            label: string;
        };
        /** @description A `KnownScanRetailSource`, or one added after this client was built. */
        ScanRetailSource: components["schemas"]["KnownScanRetailSource"];
        /**
         * @description `tag`: printed on a price tag in the shot. `web`: found by the web research.
         * @enum {string}
         */
        KnownScanRetailSource: "tag" | "web";
        /**
         * @description How the household's own sales of items like it are moving: the last 90 days against the
         *     9 months before. `label` only when the numbers support a direction. Marketplace trends
         *     come with the comparisons (a later `source`).
         */
        ScanTrend: {
            source: components["schemas"]["ScanTrendSource"];
            direction: components["schemas"]["ScanTrendDirection"];
            /** Format: int32 */
            recentSales: number;
            /** Format: int32 */
            earlierSales: number;
            /** Format: int32 */
            lastSoldDaysAgo?: number;
            label?: string;
            basedOn: string;
        };
        /** @description A `KnownScanTrendSource`, or one added after this client was built. */
        ScanTrendSource: components["schemas"]["KnownScanTrendSource"];
        /**
         * @description `own_history`: the household's own sales.
         * @enum {string}
         */
        KnownScanTrendSource: "own_history";
        /** @description A `KnownScanTrendDirection`, or one added after this client was built. */
        ScanTrendDirection: components["schemas"]["KnownScanTrendDirection"];
        /** @enum {string} */
        KnownScanTrendDirection: "up" | "down" | "steady" | "unknown";
        /**
         * @description What the web said about the brand and item (`researchScan`), always under `label`: its
         *     retail price and how such items resell, every number with the pages it came from. Web
         *     info, never sold prices.
         */
        ScanResearch: {
            status: components["schemas"]["ScanResearchStatus"];
            /** @description "Web info - not sold listings". */
            label: string;
            retail?: components["schemas"]["ScanResearchRetail"];
            resale?: components["schemas"]["ScanResearchResale"];
            reputation: components["schemas"]["ScanResearchReputation"];
            /** @description What the pages said, in a sentence naming them. */
            summary?: string;
            /** @description Answered from an earlier research of the same brand and item. */
            cached: boolean;
        };
        /** @description A `KnownScanResearchStatus`, or one added after this client was built. */
        ScanResearchStatus: components["schemas"]["KnownScanResearchStatus"];
        /**
         * @description `found`: a page backs a retail price or a resale range. `not_found`: nothing the search
         *     returned did. `no_brand`: the read named no brand to look up.
         * @enum {string}
         */
        KnownScanResearchStatus: "found" | "not_found" | "no_brand";
        /** @description A `KnownScanResearchReputation`, or one added after this client was built. */
        ScanResearchReputation: components["schemas"]["KnownScanResearchReputation"];
        /** @enum {string} */
        KnownScanResearchReputation: "strong" | "average" | "weak" | "unknown";
        ScanResearchRetail: {
            low: components["schemas"]["Money"];
            high: components["schemas"]["Money"];
            sources: components["schemas"]["ScanWebSource"][];
            /** @description The exact model, or each likely model the range covers. */
            models: string[];
        };
        ScanResearchResale: {
            low: components["schemas"]["Money"];
            high: components["schemas"]["Money"];
            sources: components["schemas"]["ScanWebSource"][];
        };
        ScanWebSource: {
            site: string;
            /** Format: uri */
            url: string;
        };
        /**
         * @description A bin, shelf, or box where items are kept, named by the short code on its sticker, such
         *     as `B-12` (docs/features/storage-bins.md).
         */
        StorageLocation: {
            id: components["schemas"]["Id"];
            /**
             * @description The code on the bin's sticker, `B-12`: letters, digits, spaces, and `- . /`, stored in
             *     capitals. Unique in the account, whatever its case.
             */
            code: string;
            /** @description Where the bin is, in the seller's words, such as "Garage shelf 3". */
            label?: string;
            /**
             * Format: int32
             * @description The items in the bin that have not sold.
             */
            itemCount: number;
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        /** @description Every bin of the account, at most 1000. */
        StorageLocationPage: {
            /** @description By code, with numbers in number order (`B-2` before `B-12`). */
            data: components["schemas"]["StorageLocation"][];
            /**
             * @description A code for the next bin, to offer when the seller makes one: the number after the
             *     highest of the newest bin's series (`B-13` after `B-12`), or `B-1` for the first.
             */
            nextCode: string;
        };
        StorageLocationCreate: {
            /**
             * @description Letters, digits, spaces, and `- . /`; stored trimmed and in capitals. A code another
             *     bin of the account has is `409 already_exists`.
             */
            code: string;
            /** @description Blank or left out means none. */
            label?: string;
        };
        /** @description The bin's new code and label; a label left out is cleared. */
        StorageLocationReplace: {
            code: string;
            label?: string;
        };
        /** @description An item in the bin. */
        StorageLocationItem: {
            itemId: components["schemas"]["Id"];
            sku: components["schemas"]["Sku"];
            /** @description The code the seller sees for the item, when it has one; `sku` is the system's own. */
            clientCode?: components["schemas"]["ClientCode"];
            title?: string;
            status: components["schemas"]["ItemStatus"];
            /**
             * Format: uri
             * @description The item's cover photo, small; absent until a photo is processed.
             */
            thumbnailUrl?: string;
        };
        /** @description A bin and the items in it that have not sold. */
        StorageLocationDetail: {
            location: components["schemas"]["StorageLocation"];
            /** @description The newest items first, at most 500 (`location.itemCount` counts them all). */
            items: components["schemas"]["StorageLocationItem"][];
        };
        StorageLocationItemsAdd: {
            /**
             * @description The items to put in the bin; each leaves the bin it was in. An item already in this
             *     bin stays. An id that is not an item of this account is `422` with a `fieldErrors`
             *     entry.
             */
            itemIds: components["schemas"]["Id"][];
        };
        /**
         * @description A `KnownClientColor`, or a shade added after this client was built. Clients draw an unknown
         *     shade with a neutral color.
         */
        ClientColor: components["schemas"]["KnownClientColor"];
        /**
         * @description The named shade that marks a client's items everywhere. Each app's design system draws the
         *     name in light and dark; no color value is ever stored or sent.
         * @enum {string}
         */
        KnownClientColor: "coral" | "tangerine" | "sunflower" | "lime" | "emerald" | "teal" | "sky" | "cobalt" | "violet" | "magenta";
        /**
         * @description A `KnownClientUpdateCadence`, or a choice added after this client was built. Clients show an
         *     unknown choice generically.
         */
        ClientUpdateCadence: components["schemas"]["KnownClientUpdateCadence"];
        /**
         * @description When the client wants to hear how their items are doing: `weekly`, or `before_payday` (once,
         *     before the seller pays them for the month).
         * @enum {string}
         */
        KnownClientUpdateCadence: "weekly" | "before_payday";
        /**
         * @description The capitals a client's item codes start with, `JR` in `JR044`: 2 to 4 letters, usually the
         *     client's initials. No two clients of an account share them.
         */
        ClientCodeLetters: string;
        /**
         * @description How the client is paid: a label and a short handle. It is a note for the seller, who pays
         *     by hand; never an account, card, or routing number.
         */
        ClientPayoutMethod: {
            /** @description Such as `Venmo`, `Zelle`, or `Cash`. */
            label: string;
            /** @description The client's name there, such as `@jane-roe`. */
            handle?: string;
        };
        /**
         * @description A person whose items the seller sells for them (docs/features/clients.md). `number` is
         *     theirs for good: the app calls them "Client 1" in lists and shows the name on their page.
         */
        Client: {
            id: components["schemas"]["Id"];
            /**
             * Format: int32
             * @description 1 for the account's first client, 2 for the next. Never changed, and never given to
             *     another client, even after this one is deleted.
             */
            number: number;
            name: string;
            codeLetters: components["schemas"]["ClientCodeLetters"];
            color: components["schemas"]["ClientColor"];
            phone?: string;
            email?: string;
            updateCadence: components["schemas"]["ClientUpdateCadence"];
            payoutMethod?: components["schemas"]["ClientPayoutMethod"];
            /**
             * Format: int32
             * @description Every item of this client in Listora, sold ones included.
             */
            itemCount: number;
            /**
             * Format: int32
             * @description How many of them are still for sale: a draft, ready, or listed, and not given back to
             *     the client. The first group of the client's page. The server always sends it and the
             *     two fields after it; they are optional so that a copy of the clients an app saved on
             *     the device before these fields existed still reads.
             */
            forSaleItemCount?: number;
            /**
             * Format: int32
             * @description How many of them sold: sold, sold and still being ended elsewhere, or shipped. The
             *     second group of the client's page. An item given back unsold, or hidden, is in neither
             *     number, only in `itemCount`.
             */
            soldItemCount?: number;
            /**
             * @description The two numbers in the words the apps show as given where they used to count every
             *     item: `8 for sale, 4 sold`.
             */
            itemsNote?: string;
            /**
             * @description The code this client's next item takes, such as `JR045`: the one after the highest code
             *     on the client's items, or, when the seller set the next code (`nextCodeSet`), the first
             *     one not in use at or after the code she set. Never a code in use.
             */
            nextCode: components["schemas"]["ClientCode"];
            /**
             * @description The code the seller set this client's next code to (`setClientNextCode`), such as
             *     `JR015`. Left out while the next code follows the highest code on the client's items.
             *     `nextCode` differs from it when that code is in use.
             */
            nextCodeSet?: components["schemas"]["ClientCode"];
            /**
             * @description A sentence the app shows as given beside the next code, present when codes in use were
             *     passed over to reach it: `JR015 to JR020 are already in use, so the next code is JR021.`
             */
            nextCodeNote?: string;
            /**
             * @description Present and `true` for a client Listora made from a code on the seller's listings
             *     (docs/features/imports.md) that still has only its letters for a name: the app asks
             *     the seller to say who it is. Saving the client under a name of its own ends it.
             */
            needsDetails?: boolean;
            /**
             * Format: date
             * @description The day this client's sales count from, in the seller's calendar, when one was set: the
             *     first of the month for a client Listora made from a code, or the day the client was
             *     moved to. A sale before it is the seller's own. Left out for a client whose sales count
             *     from the moment it was added (`createdAt`), as for every client the seller adds.
             */
            salesCountFrom?: string;
            /**
             * @description A sentence the app shows as given on the client's page, present with `salesCountFrom`:
             *     `This client's sales count from December 1, 2026. Earlier sales stay yours.`
             */
            salesNote?: string;
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        /** @description Every client of the account (at most 200), and how many items are not a client's. */
        ClientList: {
            /** @description By `number`, the first client first. */
            data: components["schemas"]["Client"][];
            /**
             * Format: int32
             * @description Items the seller has not sorted yet ("To sort"): neither their own nor a client's. The
             *     app hides the section once this is 0.
             */
            unsortedItemCount: number;
            /**
             * Format: int32
             * @description The seller's own items ("My own").
             */
            ownItemCount: number;
        };
        ClientCreate: {
            /** @description Stored trimmed; blank is `422`. */
            name: string;
            /**
             * @description 2 to 4 letters, stored in capitals. Letters another client of the account has are
             *     `409 already_exists`; the seller adds a letter to tell the two apart.
             */
            codeLetters: string;
            /** @description Left out, the server picks the shade the fewest clients have. */
            color?: components["schemas"]["KnownClientColor"];
            /** @description Digits, spaces, and `+ - ( ) .`; blank or left out means none. */
            phone?: string;
            /** @description Blank or left out means none. */
            email?: string;
            /** @description `before_payday` when left out. */
            updateCadence?: components["schemas"]["KnownClientUpdateCadence"];
            payoutMethod?: components["schemas"]["ClientPayoutMethod"];
        };
        /**
         * @description The client's details as a whole: `phone`, `email`, and `payoutMethod` left out are cleared.
         *     The number never changes. Changing `codeLetters` changes the codes given out from now on;
         *     codes already on items stay as they are.
         */
        ClientReplace: {
            name: string;
            codeLetters: string;
            color: components["schemas"]["KnownClientColor"];
            phone?: string;
            email?: string;
            updateCadence: components["schemas"]["KnownClientUpdateCadence"];
            payoutMethod?: components["schemas"]["ClientPayoutMethod"];
        };
        /** @description Code letters to offer for a new client's name. */
        ClientCodeLettersSuggestion: {
            /**
             * @description The name's initials (`JR` for Jane Roe); absent when the name has no two letters to take.
             *     When they differ from `letters`, another client already has them.
             */
            initials?: components["schemas"]["ClientCodeLetters"];
            /**
             * @description Letters no client of the account has: the initials, or the initials with the next letter
             *     of the name added (`JRO`).
             */
            letters: components["schemas"]["ClientCodeLetters"];
        };
        /**
         * @description The day the seller took a bag of a client's items. The client's 90 days count from it
         *     (docs/features/pickups.md).
         */
        ClientPickup: {
            id: components["schemas"]["Id"];
            clientId: components["schemas"]["Id"];
            /** Format: date */
            pickedUpOn: string;
            /**
             * Format: int32
             * @description The items that came in this pickup.
             */
            itemCount: number;
            createdAt: components["schemas"]["Timestamp"];
            updatedAt: components["schemas"]["Timestamp"];
        };
        /** @description A client's pickups, at most 500. */
        ClientPickupList: {
            /** @description The newest pickup day first. */
            data: components["schemas"]["ClientPickup"][];
        };
        ClientPickupCreate: {
            /**
             * Format: date
             * @description The day of the pickup, in the seller's own calendar; the app fills in today.
             */
            pickedUpOn: string;
        };
        ClientPickupReplace: {
            /** Format: date */
            pickedUpOn: string;
        };
        ItemsOwnerSet: {
            /**
             * @description The items to move, in the order codes are given out with `assignCodes`. An id that is
             *     not an item of this account is `422` with a `fieldErrors` entry.
             */
            itemIds: components["schemas"]["Id"][];
            owner: components["schemas"]["ItemOwnerChoice"];
            /**
             * @description `true`, with a client as the owner: each item that has no code afterwards takes the
             *     client's next one. Left out, the items wait for `setItemClientCode`, so the seller can
             *     type the codes already written down.
             * @default false
             */
            assignCodes: boolean;
        };
        ItemsOwnerResult: {
            /** @description The named items as they are now, in the order of `itemIds`. */
            data: components["schemas"]["ItemSummary"][];
        };
        /** @description The next code the seller sets for a client, or nothing to follow the items again. */
        ClientNextCodeSet: {
            /**
             * @description The code the client's codes go on from, such as `JR015`, as the seller typed it: the
             *     client's own letters and a number from 1 to 999999, or the number alone (`15`). Small
             *     letters, a space or dash before the number, and missing or extra leading zeros are
             *     accepted. Left out: the next code follows the highest code on the client's items again.
             */
            code?: string;
        };
        ItemClientCodeSet: {
            /**
             * @description A code the seller typed, such as `JR044`: the client's own letters and a number from 1
             *     to 999999. Small letters, a space or dash before the number, and missing or extra
             *     leading zeros are accepted and stored the one way (`jr 44` is `JR044`). Left out: the
             *     item takes its client's next code, unless it already has one, which it keeps.
             */
            code?: string;
        };
        /**
         * @description A `KnownClientAgreementContentType`, or a kind of file added after this client was built.
         *     Clients offer a page of an unknown kind to save or share, without showing it.
         */
        ClientAgreementContentType: components["schemas"]["KnownClientAgreementContentType"];
        /**
         * @description What a page is: a photo (`image/jpeg`) or a PDF file (`application/pdf`).
         * @enum {string}
         */
        KnownClientAgreementContentType: "image/jpeg" | "application/pdf";
        /**
         * @description One page of a client's signed agreement (docs/features/clients.md): a photo or a PDF file
         *     kept privately with the client. It names the file; `getClientAgreementPage` reads it.
         */
        ClientAgreementPage: {
            id: components["schemas"]["Id"];
            contentType: components["schemas"]["ClientAgreementContentType"];
            /**
             * Format: int32
             * @description The stored file's size.
             */
            byteSize: number;
            /** @description Lowercase hex SHA-256 of the stored file, to check a read against. */
            sha256: string;
            createdAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description The signed agreement kept with a client: its pages in order, none when no agreement is
         *     kept. A page uploaded and not saved yet is not listed.
         */
        ClientAgreement: {
            pages: components["schemas"]["ClientAgreementPage"][];
        };
        ClientAgreementPageAdd: {
            /**
             * @description The file, base64-encoded: a JPEG photo or a PDF, at most 5 MiB (5,242,880 bytes). A
             *     photo is at most 4096 x 4096 pixels (the app sends 2048 on the long side).
             */
            dataBase64: string;
        };
        ClientAgreementReplace: {
            /** @description The agreement's pages, in order; each a page of this client. */
            pageIds: components["schemas"]["Id"][];
        };
        /** @description A page of a client's signed agreement with its file. */
        ClientAgreementPageContent: {
            id: components["schemas"]["Id"];
            contentType: components["schemas"]["ClientAgreementContentType"];
            /** Format: int32 */
            byteSize: number;
            /** @description Lowercase hex SHA-256 of the file. */
            sha256: string;
            /** @description The file, base64-encoded. */
            dataBase64: string;
        };
        /**
         * @description A `KnownPickupStage`, or a stage added after this client was built, which clients show by
         *     its `daysLeftLabel` alone.
         */
        PickupStage: components["schemas"]["KnownPickupStage"];
        /**
         * @description Where a pickup is in its 90 days. `listing`: through its "finish listing by" day (the pickup
         *     day plus 14 days). `selling`: after it, before the heads-up. `heads_up`: from day 75 until
         *     the day before it goes back. `give_back`: from its "goes back on" day (the pickup day plus
         *     90 days) on.
         * @enum {string}
         */
        KnownPickupStage: "listing" | "selling" | "heads_up" | "give_back";
        /**
         * @description A `KnownPickupItemState`, or a state added after this client was built, which clients show
         *     generically.
         */
        PickupItemState: components["schemas"]["KnownPickupItemState"];
        /**
         * @description What became of an item that came in a pickup. `to_list`: not on a marketplace yet.
         *     `listed`: on one. `archived`: put away unsold. `sold`: it sold, so it never goes back.
         *     `returned`: the seller gave it back to the client. The first three are still with the
         *     seller, unsold: they go back when the pickup's 90 days end.
         * @enum {string}
         */
        KnownPickupItemState: "to_list" | "listed" | "archived" | "sold" | "returned";
        /**
         * @description A `KnownPickupItemStage`, or a stage added after this client was built, which clients show
         *     like `on_time`.
         */
        PickupItemStage: components["schemas"]["KnownPickupItemStage"];
        /**
         * @description What an item on the clock needs from the seller. `on_time`: unsold, before day 75.
         *     `heads_up`: unsold, from day 75: drop the price or push it once more. `give_back`: unsold
         *     when its 90 days ended, so it goes back to the client. `done`: sold or given back.
         * @enum {string}
         */
        KnownPickupItemStage: "on_time" | "heads_up" | "give_back" | "done";
        /** @description A pickup's items, counted by what became of them. */
        PickupTally: {
            /**
             * Format: int32
             * @description Every item that came in the pickup.
             */
            items: number;
            /** Format: int32 */
            toList: number;
            /** Format: int32 */
            listed: number;
            /** Format: int32 */
            archived: number;
            /** Format: int32 */
            sold: number;
            /** Format: int32 */
            returned: number;
            /**
             * Format: int32
             * @description Still with the seller, unsold (`toList`, `listed`, and `archived` together).
             */
            out: number;
        };
        /**
         * @description A pickup (a bag the seller collected from a client on a day) and its 90-day clock, read on
         *     the seller's today. The dates follow from the pickup day alone; the days and the stage from
         *     today.
         */
        PickupClockPickup: {
            id: components["schemas"]["Id"];
            client: components["schemas"]["ItemClient"];
            /** Format: date */
            pickedUpOn: string;
            /**
             * Format: date
             * @description The pickup day plus 14 days.
             */
            finishListingBy: string;
            /**
             * Format: date
             * @description The pickup day plus 75 days.
             */
            headsUpOn: string;
            /**
             * Format: date
             * @description The pickup day plus 90 days.
             */
            goesBackOn: string;
            /**
             * Format: int32
             * @description Days since the pickup day, 0 on the day itself; negative for a pickup dated ahead.
             */
            day: number;
            /**
             * Format: int32
             * @description Days until it goes back; 0 on that day and after it.
             */
            daysLeft: number;
            /**
             * Format: int32
             * @description Days since it was due back; 0 until the day after.
             */
            daysOver: number;
            /** @description The days in words, for example `62 days left`, `Goes back today`, or `Due back 3 days ago`. */
            daysLeftLabel: string;
            stage: components["schemas"]["PickupStage"];
            /**
             * @description Whether the pickup still needs the seller: it has no items yet, or some are still with
             *     the seller unsold. `false` once every item sold or went back.
             */
            open: boolean;
            /**
             * @description Whether its "finish listing by" day passed with items still to list, while they can
             *     still be listed: `false` from its "goes back on" day on, when what was never listed
             *     goes back instead.
             */
            listingOverdue: boolean;
            tally: components["schemas"]["PickupTally"];
        };
        /**
         * @description An item that came in a pickup, with its place on the pickup's clock. Every item of a pickup
         *     has the pickup's days left; one that sold or went back is off the clock (`stage` `done`).
         */
        PickupClockItem: {
            id: components["schemas"]["Id"];
            /** @description The system's own code, for machine work; the seller sees `clientCode`. */
            sku: components["schemas"]["Sku"];
            clientCode?: components["schemas"]["ClientCode"];
            title?: string;
            /**
             * Format: uri
             * @description The item's cover photo, small; absent until a photo is processed.
             */
            thumbnailUrl?: string;
            listPrice?: components["schemas"]["Money"];
            status: components["schemas"]["ItemStatus"];
            state: components["schemas"]["PickupItemState"];
            stage: components["schemas"]["PickupItemStage"];
            client: components["schemas"]["ItemClient"];
            pickup: components["schemas"]["ItemPickup"];
            /** Format: date */
            goesBackOn: string;
            /** Format: int32 */
            daysLeft: number;
            /** Format: int32 */
            daysOver: number;
            /**
             * @description The item's place on the clock in words: the pickup's days (`12 days left`,
             *     `Due back 3 days ago`) while it is still out, otherwise `Sold` or `Returned`.
             */
            daysLeftLabel: string;
            /**
             * Format: date
             * @description The day the seller gave it back.
             */
            returnedOn?: string;
            /**
             * @description The marketplaces where a listing of the item may still be live. Not empty on a returned
             *     item means a buyer can still buy what the seller no longer has.
             */
            liveOn: components["schemas"]["Marketplace"][];
        };
        /**
         * @description The 90-day clock of the account's pickups, or of one client's, on the seller's today: every
         *     pickup with its dates and tally, and the items that need the seller.
         */
        PickupClock: {
            /**
             * Format: date
             * @description The seller's calendar day the clock was read on.
             */
            today: string;
            /**
             * @description The pickups that still need the seller first, the one that goes back soonest first;
             *     then the finished ones, the newest first.
             */
            pickups: components["schemas"]["PickupClockPickup"][];
            /**
             * @description Unsold items from day 75, the fewest days left first: drop the price or push them once
             *     more. At most 500.
             */
            headsUp: components["schemas"]["PickupClockItem"][];
            /**
             * @description The Give back list: unsold items whose 90 days ended, the longest overdue first. At
             *     most 500.
             */
            giveBack: components["schemas"]["PickupClockItem"][];
            /**
             * @description Items already given back whose listing may still be live somewhere, for the seller to
             *     take down. At most 500.
             */
            stillListed: components["schemas"]["PickupClockItem"][];
        };
        /** @description One pickup's clock and its items. */
        PickupClockPickupDetail: {
            /** Format: date */
            today: string;
            pickup: components["schemas"]["PickupClockPickup"];
            /**
             * @description The pickup's items: the ones still with the seller first, then sold, then returned; by
             *     code within each. At most 500.
             */
            items: components["schemas"]["PickupClockItem"][];
        };
        ItemReturn: {
            /**
             * Format: date
             * @description The day the seller handed the item back, in their own calendar. Left out, it is the
             *     seller's today. Not before the item's pickup day, and not after today.
             */
            returnedOn?: string;
        };
        /**
         * @description A `KnownItemReturnOutcome`, or an outcome added after this client was built, which clients
         *     show by its `statusDisplay` and `message`.
         */
        ItemReturnOutcome: components["schemas"]["KnownItemReturnOutcome"];
        /**
         * @description `ending`: an End listing change was queued; `operationId` names it, and the listing shows
         *     as ended only once the marketplace confirmed it or the seller did. `left_up`: nothing was
         *     queued and the listing is still up; `message` says why and what the seller can do.
         * @enum {string}
         */
        KnownItemReturnOutcome: "ending" | "left_up";
        /** @description What giving an item back did about one of its live listings. */
        ItemReturnListing: {
            listingId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            outcome: components["schemas"]["ItemReturnOutcome"];
            statusDisplay: components["schemas"]["StatusDisplay"];
            /** @description A sentence the app shows as given. */
            message: string;
            /** @description The End listing operation, for `ending`. */
            operationId?: components["schemas"]["Id"];
        };
        /** @description An item given back to its client, and what was done about each live listing. */
        ItemReturnResult: {
            itemId: components["schemas"]["Id"];
            /** Format: date */
            returnedOn: string;
            /** @description One entry per listing that was live; empty when none was. */
            listings: components["schemas"]["ItemReturnListing"][];
        };
        /**
         * @description The pickup a `finish_listing`, `pickup_heads_up`, or `give_back` card is about, with the
         *     dates of its 90-day clock (docs/features/pickups.md). The client is named by number, as
         *     every list names one.
         */
        TodayPickup: {
            pickupId: components["schemas"]["Id"];
            clientId: components["schemas"]["Id"];
            /**
             * Format: int32
             * @description The client's number, as in "Client 1".
             */
            clientNumber: number;
            clientColor: components["schemas"]["ClientColor"];
            /** Format: date */
            pickedUpOn: string;
            /**
             * Format: date
             * @description The pickup day plus 14 days.
             */
            finishListingBy: string;
            /**
             * Format: date
             * @description The pickup day plus 90 days.
             */
            goesBackOn: string;
            /**
             * Format: int32
             * @description Days until it goes back; 0 on that day and after it.
             */
            daysLeft: number;
            /**
             * Format: int32
             * @description The items the card is about, those to list, to push once more, or to give back.
             */
            itemCount: number;
        };
        /**
         * @description A `KnownConsignmentReturnPolicy`, or a policy added after this client was built. Clients
         *     show an unknown policy generically.
         */
        ConsignmentReturnPolicy: components["schemas"]["KnownConsignmentReturnPolicy"];
        /**
         * @description What a return does once its sale was paid out to the client: `deduct_from_next` takes the
         *     client's share off their next statement; with `seller_covers` the client keeps it and the
         *     seller bears the whole return.
         * @enum {string}
         */
        KnownConsignmentReturnPolicy: "deduct_from_next" | "seller_covers";
        /**
         * @description One version of the account's consignment deal (docs/features/consignment.md). The same deal
         *     covers every client. Fees and shipping come off a sold item first; the client then gets
         *     `clientShareBasisPoints` of what is left and the seller keeps the rest, or
         *     `highValueClientShareBasisPoints` when the item's own sale price is strictly over
         *     `highValueThreshold`. An item keeps the terms of the day it sold.
         */
        ConsignmentTerms: {
            /** @description Absent for the standard deal, which cannot be deleted. */
            id?: components["schemas"]["Id"];
            /**
             * Format: date
             * @description The first day items sold fall under these terms; absent for the standard deal.
             */
            effectiveFrom?: string;
            /**
             * @description True for the deal every account starts with (40% to the client, 50% over $150.00, a
             *     return after payout taken off the next statement), in effect until a version of the
             *     account's own takes over.
             */
            standard: boolean;
            /** @description True for the one version an item sold today falls under. */
            inEffect: boolean;
            /**
             * Format: int32
             * @description The client's part of what is left after fees and shipping; `4000` is 40%.
             */
            clientShareBasisPoints: number;
            /** @description An item sold for more than this takes the high-value share. */
            highValueThreshold: components["schemas"]["Money"];
            /** Format: int32 */
            highValueClientShareBasisPoints: number;
            returnAfterPayout: components["schemas"]["ConsignmentReturnPolicy"];
        };
        /** @description The standard deal, then the account's own versions by the day each took effect. */
        ConsignmentTermsList: {
            data: components["schemas"]["ConsignmentTerms"][];
        };
        /** @description A new version of the deal, for items sold from `effectiveFrom` on. */
        ConsignmentTermsCreate: {
            /** Format: date */
            effectiveFrom: string;
            /** Format: int32 */
            clientShareBasisPoints: number;
            /** @description In dollars, 0 or more. */
            highValueThreshold: components["schemas"]["Money"];
            /** Format: int32 */
            highValueClientShareBasisPoints: number;
            /** @description `deduct_from_next` when left out. */
            returnAfterPayout?: components["schemas"]["KnownConsignmentReturnPolicy"];
        };
        /**
         * @description A `KnownConsignmentLineKind`, or a kind added after this client was built. Clients show an
         *     unknown kind with its amounts as given.
         */
        ConsignmentLineKind: components["schemas"]["KnownConsignmentLineKind"];
        /**
         * @description `sale`: a client's item that sold. `return`: the return of a sale that was paid out on an
         *     earlier statement; its amounts are negative.
         * @enum {string}
         */
        KnownConsignmentLineKind: "sale" | "return";
        /**
         * @description A `KnownConsignmentLineBasis`, or a basis added after this client was built. Clients treat
         *     an unknown basis as not final.
         */
        ConsignmentLineBasis: components["schemas"]["KnownConsignmentLineBasis"];
        /**
         * @description Where a line's fees come from. `marketplace`: the marketplace's own figures. `entered`: the
         *     payout the marketplace showed for the order, typed by the seller (`setSaleSitePayout`).
         *     `estimated`: only Listora's estimate, so the line is not final: the app labels it
         *     "estimated" and its statement cannot be marked paid until the payout is typed.
         * @enum {string}
         */
        KnownConsignmentLineBasis: "marketplace" | "entered" | "estimated";
        /**
         * @description One line of the split: a client's sold item with its fees and shipping taken off and what
         *     is left shared, or the return of a paid sale. `net` is `salePrice` plus `shippingCharged`
         *     minus `fees` and `shipping`, and `clientShare` plus `sellerShare` is always `net`. A loss
         *     (`net` of zero or less) gives the client nothing.
         */
        ConsignmentLine: {
            kind: components["schemas"]["ConsignmentLineKind"];
            clientId: components["schemas"]["Id"];
            /** @description Absent on a paid line whose sale went with its marketplace's unlinking. */
            saleId?: components["schemas"]["Id"];
            /** @description Absent on a paid line whose item is gone. */
            itemId?: components["schemas"]["Id"];
            /**
             * Format: date
             * @description The seller's day it sold or, for a return, the day it was returned.
             */
            occurredOn: string;
            marketplace: components["schemas"]["Marketplace"];
            clientCode?: components["schemas"]["ClientCode"];
            title?: string;
            /** @description The item's own sale price, which the high-value rule tests. */
            salePrice: components["schemas"]["Money"];
            /** @description The item's share of the shipping the buyer paid. */
            shippingCharged: components["schemas"]["Money"];
            /** @description The item's share of the order's fees, labels left out. */
            fees: components["schemas"]["Money"];
            /** @description The item's share of the labels the marketplace deducted and of those bought outside. */
            shipping: components["schemas"]["Money"];
            /** @description What is left to share. */
            net: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description The rate applied; `4000` is 40% to the client.
             */
            clientShareBasisPoints: number;
            /** @description Rounded half up to the cent. */
            clientShare: components["schemas"]["Money"];
            /** @description The rest of `net`. */
            sellerShare: components["schemas"]["Money"];
            basis: components["schemas"]["ConsignmentLineBasis"];
            /**
             * @description On a statement's line: true when it fell before the statement's month and was not paid
             *     then.
             */
            carriedOver?: boolean;
            paidWith?: components["schemas"]["ConsignmentLinePayout"];
        };
        /** @description The paid statement a line is on. A line with one is frozen as it was paid. */
        ConsignmentLinePayout: {
            month: components["schemas"]["StatementMonth"];
            /** Format: date */
            paidOn: string;
        };
        /** @description A calendar month in the seller's time zone, `YYYY-MM`. */
        StatementMonth: string;
        /**
         * @description The split of a sale's items that are clients' (docs/features/consignment.md). `lines` is
         *     empty for a sale with no client's item, and for one canceled or returned before it was paid
         *     out. A sale paid out and then returned has its paid line and the return's.
         */
        SaleSplit: {
            saleId: components["schemas"]["Id"];
            lines: components["schemas"]["ConsignmentLine"][];
            /**
             * @description The payout the seller typed for the order, when they did; or, with `sitePayoutFromCorrection`,
             *     the payout the fees she corrected come to.
             */
            sitePayout?: components["schemas"]["Money"];
            /**
             * @description True when `sitePayout` is what the buyer paid less the fees the seller corrected
             *     (`correctSale`), not a payout she typed: the app then says so, and does not call it a
             *     payout she typed. Absent otherwise.
             */
            sitePayoutFromCorrection?: boolean;
            /** @description True while a line is from estimated fees; the app asks for the payout the site showed. */
            sitePayoutNeeded: boolean;
            /**
             * @description Whether `setSaleSitePayout` is open now: the sale stands, has a client's item, its fees
             *     are not the marketplace's own, and none of it is on a paid statement.
             */
            sitePayoutAllowed: boolean;
        };
        /** @description The payout the marketplace showed the seller for the whole order. */
        SitePayoutWrite: {
            /** @description In dollars, from 0 to the order's sale prices plus the shipping the buyer paid. */
            payout: components["schemas"]["Money"];
        };
        /**
         * @description A `KnownStatementStatus`, or a status added after this client was built. Clients show an
         *     unknown status as closed and offer no payout.
         */
        StatementStatus: components["schemas"]["KnownStatementStatus"];
        /**
         * @description `open`: not paid; its lines are computed from the sales each time. `paid`: marked paid; its
         *     lines are frozen. `settled`: a later month's payout covered everything through this month
         *     (`settledByMonth`), so it has nothing left.
         * @enum {string}
         */
        KnownStatementStatus: "open" | "paid" | "settled";
        /**
         * @description A `KnownStatementPayBlocker`, or a reason added after this client was built. Clients show
         *     `payBlockerMessage` for any reason.
         */
        StatementPayBlocker: components["schemas"]["KnownStatementPayBlocker"];
        /**
         * @description Why an open statement cannot be marked paid now. `no_lines`: nothing is on it.
         *     `estimated_lines`: a line is still from estimated fees. `nothing_owed`: the total is zero
         *     or less, so it carries to the next statement.
         * @enum {string}
         */
        KnownStatementPayBlocker: "no_lines" | "estimated_lines" | "nothing_owed";
        /** @description A statement's lines added up. */
        StatementTotals: {
            /** Format: int32 */
            lineCount: number;
            /**
             * Format: int32
             * @description Lines still from estimated fees.
             */
            estimatedCount: number;
            salePrice: components["schemas"]["Money"];
            /** @description Fees and shipping taken off before the split, less the shipping buyers paid. */
            deductions: components["schemas"]["Money"];
            net: components["schemas"]["Money"];
            /** @description What the client is owed; negative when returns outweigh the sales. */
            clientTotal: components["schemas"]["Money"];
            sellerTotal: components["schemas"]["Money"];
            /** @description The part of `clientTotal` from lines before the month began. */
            carriedClientTotal: components["schemas"]["Money"];
        };
        /** @description How and when a statement was paid. */
        StatementPayout: {
            /**
             * Format: date
             * @description The day the seller paid the client.
             */
            paidOn: string;
            amount: components["schemas"]["Money"];
            /** @description How the client was paid, as their profile said that day. */
            method?: components["schemas"]["ClientPayoutMethod"];
            note?: string;
            markedAt: components["schemas"]["Timestamp"];
        };
        /**
         * @description A client's statement for a month, without its lines. An open statement holds every line
         *     not paid yet that fell on or before the month's last day, so what an earlier month left
         *     unpaid is carried onto it.
         */
        ClientStatementSummary: {
            clientId: components["schemas"]["Id"];
            month: components["schemas"]["StatementMonth"];
            status: components["schemas"]["StatementStatus"];
            totals: components["schemas"]["StatementTotals"];
            /** @description Present on an open statement that cannot be marked paid now. */
            payBlocker?: components["schemas"]["StatementPayBlocker"];
            /** @description The reason in a sentence the app shows as given; present with `payBlocker`. */
            payBlockerMessage?: string;
            /** @description Present on a `settled` statement. */
            settledByMonth?: components["schemas"]["StatementMonth"];
            /** @description Present on a `paid` statement. */
            payout?: components["schemas"]["StatementPayout"];
        };
        /** @description A client's statements, the newest month first. */
        ClientStatementList: {
            data: components["schemas"]["ClientStatementSummary"][];
        };
        /**
         * @description A client's statement for a month with its lines, oldest first. The lines of a `paid`
         *     statement are as they were paid; those of an `open` one are today's.
         */
        ClientStatement: {
            client: components["schemas"]["ItemClient"];
            month: components["schemas"]["StatementMonth"];
            status: components["schemas"]["StatementStatus"];
            totals: components["schemas"]["StatementTotals"];
            lines: components["schemas"]["ConsignmentLine"][];
            /** @description Present on an open statement that cannot be marked paid now. */
            payBlocker?: components["schemas"]["StatementPayBlocker"];
            /** @description The reason in a sentence the app shows as given; present with `payBlocker`. */
            payBlockerMessage?: string;
            /** @description Present on a `settled` statement. */
            settledByMonth?: components["schemas"]["StatementMonth"];
            /** @description Present on a `paid` statement. */
            payout?: components["schemas"]["StatementPayout"];
        };
        /** @description Marks a statement paid. */
        StatementPayment: {
            /**
             * Format: date
             * @description The day the seller paid the client; never after today.
             */
            paidOn: string;
            /** @description The seller's IANA time zone, in which the statement's days are counted. */
            timeZone: string;
            /**
             * @description The `totals.clientTotal` the seller saw. The payout is refused when the statement has
             *     changed since, so the amount paid is always the amount shown.
             */
            expectedTotal: components["schemas"]["Money"];
            note?: string;
        };
        /**
         * @description Corrects a paid statement's payout (`correctClientStatementPayout`): the day it was paid,
         *     its note, or both. What is left out stays as it is. The amount cannot be corrected.
         */
        StatementPayoutCorrection: {
            /**
             * Format: date
             * @description The day the seller paid the client; never after today.
             */
            paidOn?: string;
            /** @description The payout's note; an empty note removes it. */
            note?: string;
            /** @description The seller's IANA time zone, in which today is counted. */
            timeZone: string;
        };
        /** @description What every client is owed for a month, by client number. */
        Payday: {
            month: components["schemas"]["StatementMonth"];
            clients: components["schemas"]["PaydayClient"][];
            /** @description The open statements' totals that are owed (more than zero), added up. */
            owedTotal: components["schemas"]["Money"];
            /** @description The month's payouts already made. */
            paidTotal: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description Lines across the open statements still from estimated fees.
             */
            estimatedCount: number;
        };
        PaydayClient: {
            client: components["schemas"]["ItemClient"];
            /** @description How the client is paid now, when their profile says. */
            payoutMethod?: components["schemas"]["ClientPayoutMethod"];
            statement: components["schemas"]["ClientStatementSummary"];
        };
        /**
         * @description The seller's take-home for a month: what the seller keeps of the clients' items sold in it
         *     (returns of paid sales taken off in the month of the return), plus the profit of the
         *     seller's own and unsorted items, minus the month's supplies.
         */
        TakeHome: {
            month: components["schemas"]["StatementMonth"];
            /** Format: int32 */
            clientItemsSold: number;
            /** @description What the seller keeps of the clients' items. */
            sellerShare: components["schemas"]["Money"];
            /** @description What the clients earned on them. */
            clientShare: components["schemas"]["Money"];
            /** Format: int32 */
            ownItemsSold: number;
            /** @description The own items' sale prices and shipping charged, minus fees, shipping, and their cost. */
            ownProfit: components["schemas"]["Money"];
            supplies: components["schemas"]["Money"];
            /** @description `sellerShare` plus `ownProfit`, minus `supplies`. */
            takeHome: components["schemas"]["Money"];
            /** @description True while any sale it counts has estimated fees. */
            estimated: boolean;
        };
        /**
         * @description The month's shipping supplies: the expenses recorded under `category` (`createExpense`),
         *     their total, and how often the seller restocks.
         */
        SuppliesLog: {
            month: components["schemas"]["StatementMonth"];
            /** @description The expense category supplies are recorded under; the app sends it to `createExpense`. */
            category: string;
            /** @description Oldest day first. */
            entries: components["schemas"]["Expense"][];
            total: components["schemas"]["Money"];
            /**
             * Format: int32
             * @description The days in the month supplies were bought on.
             */
            restockDays: number;
            /**
             * Format: date
             * @description The last day supplies were bought, in the year up to the month's end.
             */
            lastRestockedOn?: string;
            /**
             * Format: int32
             * @description The average gap between restock days in the year up to the month's end; absent with
             *     fewer than two.
             */
            averageDaysBetweenRestocks?: number;
        };
        /**
         * @description A backup of the seller's records (docs/features/backups.md), as the files that go into one
         *     zip. The server writes the files; the app makes the zip, so a locked backup's password stays
         *     on the seller's device. There is no restore: the files are for reading in a spreadsheet app
         *     when Listora cannot be reached.
         */
        Backup: {
            /** @description The name to save the zip as, for example `Listora full backup 2026-12-13.zip`. */
            fileName: string;
            /**
             * Format: date
             * @description The seller's day the backup was made on.
             */
            madeOn: string;
            /** @description The spreadsheet and text files, in the order a reader opens them. */
            files: components["schemas"]["BackupFile"][];
            /**
             * @description The photos to add, in the items' order; always empty in the small backup. At most
             *     20,000: `photoCount` is larger when more exist, and the backup's `Read me.txt` says so.
             */
            photos: components["schemas"]["BackupPhoto"][];
            /**
             * Format: int32
             * @description Every photo the backup would hold; `photos` has them all up to 20,000.
             */
            photoCount: number;
            /**
             * @description The pages of the clients' signed agreements to add, by client number and then in each
             *     agreement's order; always empty in the small backup. Only the full, locked backup holds
             *     them.
             */
            agreementPages: components["schemas"]["BackupAgreementPage"][];
        };
        /**
         * @description One file of a backup. A `.csv` file is RFC 4180 (comma-separated, double-quoted where
         *     needed, CRLF line ends, UTF-8 with a byte order mark), as `CsvExport` is, so it opens as a
         *     sheet in Numbers, Excel, and Google Sheets: the first row names the columns, amounts are
         *     plain decimal dollars (`12.50`), days are `YYYY-MM-DD`, and a text cell a spreadsheet would
         *     read as a formula starts with an apostrophe.
         */
        BackupFile: {
            /** @description The file's name in the zip, for example `Items.csv`. */
            name: string;
            /** @description The file's text. */
            content: string;
            /**
             * Format: int32
             * @description Rows after the header; 0 for a text file.
             */
            rowCount: number;
        };
        /** @description One photo of a full backup, 1600 px on its long edge, with no location or other metadata. */
        BackupPhoto: {
            /**
             * @description Where the photo goes in the zip, for example `Photos/Client 1/JR044/1.jpg`. A client is
             *     named by number and an item by its code, never by a person's name; the item's row in
             *     `Items.csv` names the same folder.
             */
            path: string;
            /**
             * Format: uri
             * @description The unguessable URL the photo is read from.
             */
            url: string;
            /**
             * Format: int64
             * @description The file's size, to check the download against.
             */
            byteSize: number;
            /** @description Lowercase hex SHA-256 of the file, to check the download against. */
            sha256: string;
        };
        /**
         * @description One page of a client's signed agreement in a full backup (docs/features/clients.md). It has
         *     no URL: the app reads the file with `getClientAgreementPage`, signed in.
         */
        BackupAgreementPage: {
            /**
             * @description Where the page goes in the zip, for example `Agreements/Client 1/Page 1.jpg`. The
             *     client is named by number, never by name.
             */
            path: string;
            clientId: components["schemas"]["Id"];
            pageId: components["schemas"]["Id"];
            /**
             * Format: int32
             * @description The file's size, to check the read against.
             */
            byteSize: number;
            /** @description Lowercase hex SHA-256 of the file, to check the read against. */
            sha256: string;
        };
        /**
         * @description A `KnownClientUpdateChannel`, or a way added after this client was built. Clients offer an
         *     unknown way only as Copy.
         */
        ClientUpdateChannel: components["schemas"]["KnownClientUpdateChannel"];
        /**
         * @description How a client wants their update: a `text` to their phone number, or an `email` to their
         *     address. The seller sends it themselves, from their own number or mail; Listora only opens
         *     it written and addressed.
         * @enum {string}
         */
        KnownClientUpdateChannel: "text" | "email";
        /**
         * @description A `KnownClientUpdateSentVia`, or a way added after this client was built. Clients show an
         *     unknown way as sent.
         */
        ClientUpdateSentVia: components["schemas"]["KnownClientUpdateSentVia"];
        /**
         * @description How an update went out: the `text` or the `email` the app opened and the seller sent, or
         *     `other` when the seller copied it and sent it another way.
         * @enum {string}
         */
        KnownClientUpdateSentVia: "text" | "email" | "other";
        /**
         * @description Whether the client is due an update (docs/features/client-updates.md). A `weekly` client is
         *     due a week after their last one. A `before_payday` client is due in the last week of each
         *     month, until the seller sends it or marks that month's statement paid. A client with no
         *     item is never due.
         */
        ClientUpdateDue: {
            due: boolean;
            /**
             * Format: date
             * @description The day the update became due or, when it is not due, the day it comes due next. Absent
             *     while the client has no item.
             */
            dueOn?: string;
            /** @description The sentence to show as given, such as `Due today` or `Next due Dec 25`. */
            label: string;
        };
        /** @description One line of the sent log, the day the seller sent a client their update. */
        ClientUpdateSent: {
            id: components["schemas"]["Id"];
            /**
             * Format: date
             * @description The seller's own day the update went out.
             */
            sentOn: string;
            via: components["schemas"]["ClientUpdateSentVia"];
            createdAt: components["schemas"]["Timestamp"];
        };
        /** @description A way the client can be reached, from their profile. */
        ClientUpdateReach: {
            channel: components["schemas"]["ClientUpdateChannel"];
            /** @description The client's phone number for `text`, their email address for `email`. */
            address: string;
        };
        /** @description The update as an email. */
        ClientUpdateEmail: {
            subject: string;
            body: string;
        };
        /**
         * @description The numbers the update was written from, the same the client's statement shows. `owed` is
         *     the client's share of everything not paid out yet.
         */
        ClientUpdateFacts: {
            /**
             * Format: int32
             * @description Items sold and not paid out yet.
             */
            soldCount: number;
            /**
             * Format: int32
             * @description Sales paid out earlier that came back since, still to take off.
             */
            returnedCount: number;
            /** @description Below zero when returns outweigh what sold. */
            owed: components["schemas"]["Money"];
            /**
             * @description True while any of it rests on estimated fees. The update then says "about", and the
             *     amount is final once the seller typed the payout the site showed.
             */
            owedEstimated: boolean;
            /**
             * Format: date
             * @description The day of the client's latest payout, if any.
             */
            lastPaidOn?: string;
            /**
             * Format: int32
             * @description Items on a marketplace now.
             */
            listedCount: number;
            /**
             * Format: int32
             * @description Items with the seller that are not on a marketplace yet.
             */
            toListCount: number;
            /**
             * Format: int32
             * @description Unsold items whose 90 days are over.
             */
            dueBackNowCount: number;
            /**
             * Format: int32
             * @description Unsold items in the last 15 of their 90 days.
             */
            dueBackSoonCount: number;
            /**
             * Format: date
             * @description The first day one of those goes back.
             */
            dueBackSoonOn?: string;
        };
        /** @description A client in the list of updates, with whether they are due one. */
        ClientUpdateSummary: {
            client: components["schemas"]["ItemClient"];
            cadence: components["schemas"]["ClientUpdateCadence"];
            due: components["schemas"]["ClientUpdateDue"];
            /** @description The update in one line, to show as given: `5 listed, 2 sold, $58.20 owed`. */
            summary: string;
            /**
             * @description How the update goes to this client: the way the seller chose for them, else a text when
             *     they have a phone number, else an email. Absent for a client with neither.
             */
            channel?: components["schemas"]["ClientUpdateChannel"];
            /** @description The latest line of the client's sent log. */
            lastSent?: components["schemas"]["ClientUpdateSent"];
        };
        /** @description Every client, the ones due an update first (the longest due first). */
        ClientUpdateList: {
            data: components["schemas"]["ClientUpdateSummary"][];
            /**
             * Format: int32
             * @description How many clients are due an update.
             */
            dueCount: number;
        };
        /**
         * @description The update written for a client (docs/features/client-updates.md): what sold and is not
         *     paid out yet, their share of it, what is listed, and what is due back. `text` and `email`
         *     say the same things. The seller reads the message, changes what they like, and sends it
         *     from their own number or mail; Listora never sends it.
         */
        ClientUpdate: {
            client: components["schemas"]["ItemClient"];
            cadence: components["schemas"]["ClientUpdateCadence"];
            due: components["schemas"]["ClientUpdateDue"];
            /** @description The update in one line, to show as given: `5 listed, 2 sold, $58.20 owed`. */
            summary: string;
            /**
             * @description How the update goes to this client: the way the seller chose for them
             *     (`setClientUpdateChannel`), else a text when they have a phone number, else an email.
             *     Absent for a client with neither, whose update can only be copied.
             */
            channel?: components["schemas"]["ClientUpdateChannel"];
            /** @description The ways the client's profile allows, a text first. */
            reach: components["schemas"]["ClientUpdateReach"][];
            /** @description The update as a text message. */
            text: string;
            email: components["schemas"]["ClientUpdateEmail"];
            facts: components["schemas"]["ClientUpdateFacts"];
            /** @description The client's sent log, the newest first; at most the latest 20. */
            sent: components["schemas"]["ClientUpdateSent"][];
        };
        ClientUpdateChannelSet: {
            channel: components["schemas"]["KnownClientUpdateChannel"];
        };
        ClientUpdateSentCreate: {
            via: components["schemas"]["KnownClientUpdateSentVia"];
        };
        /** @description A listing layout that Listora offers, with the instructions it stands for. */
        DescriptionStyleLayout: {
            /** @description The layout's stable name (`default`, `details_list`); more may be added. */
            id: string;
            /** @description What the seller reads on the choice. */
            name: string;
            /** @description What a listing in this layout holds and the sites it is used on, for the seller. */
            summary: string;
            /** @description The layout's instructions, to save as the account's `depop`. */
            depop: string;
        };
        /**
         * @description The seller said a listing of this item is the same garment when an import asked, and can
         *     undo it (`undoSameItemAnswer`). The words are the server's, in full: show them as they are.
         */
        SameItemAnswer: {
            listingId: components["schemas"]["Id"];
            marketplace: components["schemas"]["Marketplace"];
            /** @description What she said, for example "You said this Poshmark listing is the same item." */
            words: string;
            /** @description The button that undoes it, "It's a different item". */
            undoLabel: string;
            /** @description One sentence that says what goes back, to read before it is done. */
            undoExplanation: string;
        };
        SameItemUndone: {
            /** @description The item the listing is on now. */
            itemId: components["schemas"]["Id"];
            listingId: components["schemas"]["Id"];
        };
        /**
         * @description The card's three prices, from the range the call rests on (no further lookup): what to list
         *     at, leaving room for offers (the realistic sale over what the household's items go for
         *     against what they ask); the realistic sale, the middle of the range; and the fast sale, its
         *     low end. Rounded to prices a seller would type. Estimates, never sold prices; absent with
         *     no range.
         */
        ScanPrices: {
            listAt: components["schemas"]["Money"];
            realisticSale: components["schemas"]["Money"];
            fastSale: components["schemas"]["Money"];
            /** @description Where the three come from, as the seller reads it. */
            basedOn: string;
        };
    };
    responses: {
        /** @description Any error. See `KnownErrorCode` for the codes and their HTTP statuses. */
        DefaultError: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Malformed request, for example an invalid cursor (`invalid_request`). */
        BadRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description The resource does not exist in this account (`not_found`). */
        NotFound: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /**
         * @description The request conflicts with the current state, for example `version_conflict`,
         *     `invalid_state_transition`, `already_exists`, or a marketplace that is not connected.
         */
        Conflict: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description The body is well-formed but invalid (`validation_failed`, with `fieldErrors`). */
        ValidationFailed: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description A declared file is larger than allowed (`payload_too_large`). */
        PayloadTooLarge: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description The plan's quota for this action is used up (`quota_exceeded`). */
        QuotaExceeded: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description Too many requests or the daily AI budget is reached; see `retryAfterSeconds`. */
        RateLimited: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description A service the request needs is switched off or down (`service_unavailable`). */
        ServiceUnavailable: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ErrorResponse"];
            };
        };
        /** @description The operation was queued. Watch `operation.status` or the listing's `statusDisplay`. */
        ListingOperationAccepted: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["ListingOperationAccepted"];
            };
        };
    };
    parameters: {
        /**
         * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
         *     every retry of that action. The server stores the first successful response for at
         *     least 24 hours: a retry with the same key and body gets that response again without
         *     repeating the action; the same key with a different body gets
         *     `422 idempotency_key_reused`; a retry while the first request is still running gets
         *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
         *     stored, so retrying it with the same key runs it again.
         */
        IdempotencyKey: string;
        /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
        Cursor: string;
        /** @description Page size. */
        Limit: number;
        ItemId: components["schemas"]["Id"];
        PhotoId: components["schemas"]["Id"];
        SessionId: components["schemas"]["Id"];
        BatchId: components["schemas"]["Id"];
        HaulId: components["schemas"]["Id"];
        AnalysisId: components["schemas"]["Id"];
        ListingId: components["schemas"]["Id"];
        OperationId: components["schemas"]["Id"];
        AuthorizationId: components["schemas"]["Id"];
        SaleId: components["schemas"]["Id"];
        TaskId: components["schemas"]["Id"];
        OfferId: components["schemas"]["Id"];
        InviteId: components["schemas"]["Id"];
        MarketplacePath: components["schemas"]["KnownMarketplace"];
        /** @description The app installation's id, which it keeps in its Keychain. */
        InstallationId: components["schemas"]["Id"];
        RunId: components["schemas"]["Id"];
        /** @description The call's place in its run, from 0 (path parameters are text). */
        CallIndex: string;
        ImportId: components["schemas"]["Id"];
        QuestionId: components["schemas"]["Id"];
        ScanId: components["schemas"]["Id"];
        ComparisonId: components["schemas"]["Id"];
        ExpenseId: components["schemas"]["Id"];
        /** @description The calendar year. */
        ReportYear: number;
        PriceDropRuleId: components["schemas"]["Id"];
        StorageLocationId: components["schemas"]["Id"];
        ClientId: components["schemas"]["Id"];
        PickupId: components["schemas"]["Id"];
        AgreementPageId: components["schemas"]["Id"];
        /** @description Only this client's pickups and items. */
        PickupClockClientId: components["schemas"]["Id"];
        /**
         * @description The seller's IANA time zone, for example `America/New_York`: it says what day it is for
         *     them, which a pickup's days left count from. Left out, the zone the morning summary's
         *     setting keeps, and UTC until the app has saved one.
         */
        TodayTimeZone: string;
        ConsignmentTermsId: components["schemas"]["Id"];
        /** @description The statement's calendar month, `YYYY-MM`. */
        StatementMonthPath: components["schemas"]["StatementMonth"];
        /** @description The calendar month, `YYYY-MM`. */
        StatementMonthQuery: components["schemas"]["StatementMonth"];
        /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
        SellerTimeZone: string;
        ClientUpdateSentId: components["schemas"]["Id"];
        /**
         * @description The seller's IANA time zone, for example `America/New_York`: the day an item sold is named
         *     on their calendar (`Sold on Depop on Dec 15`). Left out, the zone the morning summary's
         *     setting keeps, and UTC until the app has saved one.
         */
        PullTimeZone: string;
    };
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type Id = components['schemas']['Id'];
export type Timestamp = components['schemas']['Timestamp'];
export type Sku = components['schemas']['Sku'];
export type CurrencyCode = components['schemas']['CurrencyCode'];
export type Money = components['schemas']['Money'];
export type Marketplace = components['schemas']['Marketplace'];
export type KnownMarketplace = components['schemas']['KnownMarketplace'];
export type IntegrationMode = components['schemas']['IntegrationMode'];
export type KnownIntegrationMode = components['schemas']['KnownIntegrationMode'];
export type StatusTone = components['schemas']['StatusTone'];
export type KnownStatusTone = components['schemas']['KnownStatusTone'];
export type StatusDisplay = components['schemas']['StatusDisplay'];
export type VerificationMethod = components['schemas']['VerificationMethod'];
export type Verification = components['schemas']['Verification'];
export type Provenance = components['schemas']['Provenance'];
export type KnownProvenance = components['schemas']['KnownProvenance'];
export type ErrorResponse = components['schemas']['ErrorResponse'];
export type ApiError = components['schemas']['ApiError'];
export type FieldError = components['schemas']['FieldError'];
export type ErrorCode = components['schemas']['ErrorCode'];
export type KnownErrorCode = components['schemas']['KnownErrorCode'];
export type AccountDeletion = components['schemas']['AccountDeletion'];
export type MarketplaceAccessRevocation = components['schemas']['MarketplaceAccessRevocation'];
export type Profile = components['schemas']['Profile'];
export type ProfileReplace = components['schemas']['ProfileReplace'];
export type DescriptionStyle = components['schemas']['DescriptionStyle'];
export type DescriptionStyleReplace = components['schemas']['DescriptionStyleReplace'];
export type HealthCheckStatus = components['schemas']['HealthCheckStatus'];
export type HealthLive = components['schemas']['HealthLive'];
export type HealthReady = components['schemas']['HealthReady'];
export type ItemStatus = components['schemas']['ItemStatus'];
export type KnownItemStatus = components['schemas']['KnownItemStatus'];
export type UserSettableItemStatus = components['schemas']['UserSettableItemStatus'];
export type ItemSort = components['schemas']['ItemSort'];
export type ItemCondition = components['schemas']['ItemCondition'];
export type MeasurementUnit = components['schemas']['MeasurementUnit'];
export type Measurement = components['schemas']['Measurement'];
export type ItemOwnership = components['schemas']['ItemOwnership'];
export type KnownItemOwnership = components['schemas']['KnownItemOwnership'];
export type SettableItemOwnership = components['schemas']['SettableItemOwnership'];
export type ClientCode = components['schemas']['ClientCode'];
export type ItemOwnerChoice = components['schemas']['ItemOwnerChoice'];
export type ItemClient = components['schemas']['ItemClient'];
export type ItemPickup = components['schemas']['ItemPickup'];
export type ItemDetails = components['schemas']['ItemDetails'];
export type ItemCreate = components['schemas']['ItemCreate'];
export type ItemReplace = components['schemas']['ItemReplace'];
export type Item = components['schemas']['Item'];
export type StorageLocationSummary = components['schemas']['StorageLocationSummary'];
export type ItemRelistPrompt = components['schemas']['ItemRelistPrompt'];
export type ItemSaleSummary = components['schemas']['ItemSaleSummary'];
export type ItemChangeWaitResult = components['schemas']['ItemChangeWaitResult'];
export type ItemSummary = components['schemas']['ItemSummary'];
export type ItemSummarySale = components['schemas']['ItemSummarySale'];
export type ItemPage = components['schemas']['ItemPage'];
export type PhotoRole = components['schemas']['PhotoRole'];
export type PhotoStatus = components['schemas']['PhotoStatus'];
export type ImageContentType = components['schemas']['ImageContentType'];
export type OcrLine = components['schemas']['OcrLine'];
export type Barcode = components['schemas']['Barcode'];
export type PhotoUrls = components['schemas']['PhotoUrls'];
export type Photo = components['schemas']['Photo'];
export type PhotoList = components['schemas']['PhotoList'];
export type PhotoCreate = components['schemas']['PhotoCreate'];
export type PhotoUpdate = components['schemas']['PhotoUpdate'];
export type PhotoOrder = components['schemas']['PhotoOrder'];
export type Sha256 = components['schemas']['Sha256'];
export type UploadFileCreate = components['schemas']['UploadFileCreate'];
export type UploadSessionCreate = components['schemas']['UploadSessionCreate'];
export type UploadFileStatus = components['schemas']['UploadFileStatus'];
export type HttpHeader = components['schemas']['HttpHeader'];
export type UploadTarget = components['schemas']['UploadTarget'];
export type UploadFile = components['schemas']['UploadFile'];
export type UploadSession = components['schemas']['UploadSession'];
export type AnalysisTier = components['schemas']['AnalysisTier'];
export type AnalysisStatus = components['schemas']['AnalysisStatus'];
export type AnalysisProvenance = components['schemas']['AnalysisProvenance'];
export type KnownAnalysisProvenance = components['schemas']['KnownAnalysisProvenance'];
export type Confidence = components['schemas']['Confidence'];
export type AnalyzedText = components['schemas']['AnalyzedText'];
export type AnalyzedTextList = components['schemas']['AnalyzedTextList'];
export type AnalyzedCondition = components['schemas']['AnalyzedCondition'];
export type AnalyzedDetails = components['schemas']['AnalyzedDetails'];
export type VariantSuggestion = components['schemas']['VariantSuggestion'];
export type AnalysisResult = components['schemas']['AnalysisResult'];
export type AnalysisFailure = components['schemas']['AnalysisFailure'];
export type Analysis = components['schemas']['Analysis'];
export type AnalysisApply = components['schemas']['AnalysisApply'];
export type ItemBatchItemState = components['schemas']['ItemBatchItemState'];
export type KnownItemBatchItemState = components['schemas']['KnownItemBatchItemState'];
export type ItemBatchItemProblem = components['schemas']['ItemBatchItemProblem'];
export type InteractionTotals = components['schemas']['InteractionTotals'];
export type ItemBatchPhotoProgress = components['schemas']['ItemBatchPhotoProgress'];
export type ItemBatchItem = components['schemas']['ItemBatchItem'];
export type ItemBatchProgress = components['schemas']['ItemBatchProgress'];
export type ItemBatch = components['schemas']['ItemBatch'];
export type ItemBatchItemCreate = components['schemas']['ItemBatchItemCreate'];
export type ItemBatchItemSubmit = components['schemas']['ItemBatchItemSubmit'];
export type ItemBatchItemInteraction = components['schemas']['ItemBatchItemInteraction'];
export type ItemBatchInteractionReplace = components['schemas']['ItemBatchInteractionReplace'];
export type Haul = components['schemas']['Haul'];
export type HaulPage = components['schemas']['HaulPage'];
export type HaulCreate = components['schemas']['HaulCreate'];
export type HaulReplace = components['schemas']['HaulReplace'];
export type HaulItemsAdd = components['schemas']['HaulItemsAdd'];
export type AiPriceEstimate = components['schemas']['AiPriceEstimate'];
export type SoldDataSource = components['schemas']['SoldDataSource'];
export type KnownSoldDataSource = components['schemas']['KnownSoldDataSource'];
export type SoldComparables = components['schemas']['SoldComparables'];
export type PriceTierName = components['schemas']['PriceTierName'];
export type PriceBasis = components['schemas']['PriceBasis'];
export type KnownPriceBasis = components['schemas']['KnownPriceBasis'];
export type PriceTier = components['schemas']['PriceTier'];
export type FloorBreakdown = components['schemas']['FloorBreakdown'];
export type MarketplaceFloor = components['schemas']['MarketplaceFloor'];
export type FeeEstimateSource = components['schemas']['FeeEstimateSource'];
export type KnownFeeEstimateSource = components['schemas']['KnownFeeEstimateSource'];
export type ResearchLink = components['schemas']['ResearchLink'];
export type PricingSuggestion = components['schemas']['PricingSuggestion'];
export type UsageMetric = components['schemas']['UsageMetric'];
export type KnownUsageMetric = components['schemas']['KnownUsageMetric'];
export type QuotaUsage = components['schemas']['QuotaUsage'];
export type Usage = components['schemas']['Usage'];
export type VoiceCorrectionRequest = components['schemas']['VoiceCorrectionRequest'];
export type VoiceCorrection = components['schemas']['VoiceCorrection'];
export type VoiceCorrectionChange = components['schemas']['VoiceCorrectionChange'];
export type VoiceCorrectionField = components['schemas']['VoiceCorrectionField'];
export type KnownVoiceCorrectionField = components['schemas']['KnownVoiceCorrectionField'];
export type PrefillFieldKey = components['schemas']['PrefillFieldKey'];
export type KnownPrefillFieldKey = components['schemas']['KnownPrefillFieldKey'];
export type PrefillSource = components['schemas']['PrefillSource'];
export type KnownPrefillSource = components['schemas']['KnownPrefillSource'];
export type PrefillOption = components['schemas']['PrefillOption'];
export type PrefillField = components['schemas']['PrefillField'];
export type MarketplacePrefill = components['schemas']['MarketplacePrefill'];
export type ItemMarketplacePrefill = components['schemas']['ItemMarketplacePrefill'];
export type PrefillDetails = components['schemas']['PrefillDetails'];
export type PrefillAnswerField = components['schemas']['PrefillAnswerField'];
export type PrefillAnswer = components['schemas']['PrefillAnswer'];
export type ListingStatus = components['schemas']['ListingStatus'];
export type KnownListingStatus = components['schemas']['KnownListingStatus'];
export type ListingAction = components['schemas']['ListingAction'];
export type KnownListingAction = components['schemas']['KnownListingAction'];
export type ListingActionAvailability = components['schemas']['ListingActionAvailability'];
export type ListingAspect = components['schemas']['ListingAspect'];
export type ListingVariant = components['schemas']['ListingVariant'];
export type ListingCreate = components['schemas']['ListingCreate'];
export type SharedListingUrl = components['schemas']['SharedListingUrl'];
export type ListingLinkCreate = components['schemas']['ListingLinkCreate'];
export type SharedListingImport = components['schemas']['SharedListingImport'];
export type SharedListingImportResult = components['schemas']['SharedListingImportResult'];
export type ListingVariantReplace = components['schemas']['ListingVariantReplace'];
export type ListingPriceChange = components['schemas']['ListingPriceChange'];
export type ListingEndReason = components['schemas']['ListingEndReason'];
export type ListingEnd = components['schemas']['ListingEnd'];
export type Listing = components['schemas']['Listing'];
export type ListingStatusSummary = components['schemas']['ListingStatusSummary'];
export type ListingList = components['schemas']['ListingList'];
export type ListingPage = components['schemas']['ListingPage'];
export type ListingOperationAccepted = components['schemas']['ListingOperationAccepted'];
export type MarketplaceCategory = components['schemas']['MarketplaceCategory'];
export type MarketplaceCategories = components['schemas']['MarketplaceCategories'];
export type FailedPostFieldKey = components['schemas']['FailedPostFieldKey'];
export type KnownFailedPostFieldKey = components['schemas']['KnownFailedPostFieldKey'];
export type FailedPostFieldState = components['schemas']['FailedPostFieldState'];
export type KnownFailedPostFieldState = components['schemas']['KnownFailedPostFieldState'];
export type FailedPostEditor = components['schemas']['FailedPostEditor'];
export type KnownFailedPostEditor = components['schemas']['KnownFailedPostEditor'];
export type FailedPostTryAgain = components['schemas']['FailedPostTryAgain'];
export type KnownFailedPostTryAgain = components['schemas']['KnownFailedPostTryAgain'];
export type FailedPostPhoto = components['schemas']['FailedPostPhoto'];
export type FailedPostField = components['schemas']['FailedPostField'];
export type FailedPostItem = components['schemas']['FailedPostItem'];
export type FailedPost = components['schemas']['FailedPost'];
export type FailedPostPage = components['schemas']['FailedPostPage'];
export type OperationKind = components['schemas']['OperationKind'];
export type KnownOperationKind = components['schemas']['KnownOperationKind'];
export type OperationStatus = components['schemas']['OperationStatus'];
export type KnownOperationStatus = components['schemas']['KnownOperationStatus'];
export type OperationOriginType = components['schemas']['OperationOriginType'];
export type KnownOperationOriginType = components['schemas']['KnownOperationOriginType'];
export type OperationOrigin = components['schemas']['OperationOrigin'];
export type OperationError = components['schemas']['OperationError'];
export type Operation = components['schemas']['Operation'];
export type OperationPage = components['schemas']['OperationPage'];
export type OperationEvent = components['schemas']['OperationEvent'];
export type OperationEventPage = components['schemas']['OperationEventPage'];
export type ConnectionStatus = components['schemas']['ConnectionStatus'];
export type KnownConnectionStatus = components['schemas']['KnownConnectionStatus'];
export type CapabilityMode = components['schemas']['CapabilityMode'];
export type KnownCapabilityMode = components['schemas']['KnownCapabilityMode'];
export type MarkSoldMode = components['schemas']['MarkSoldMode'];
export type KnownMarkSoldMode = components['schemas']['KnownMarkSoldMode'];
export type ConnectMethod = components['schemas']['ConnectMethod'];
export type KnownConnectMethod = components['schemas']['KnownConnectMethod'];
export type VerifyReadMode = components['schemas']['VerifyReadMode'];
export type KnownVerifyReadMode = components['schemas']['KnownVerifyReadMode'];
export type ImportListingsMode = components['schemas']['ImportListingsMode'];
export type KnownImportListingsMode = components['schemas']['KnownImportListingsMode'];
export type ImageTransportMode = components['schemas']['ImageTransportMode'];
export type KnownImageTransportMode = components['schemas']['KnownImageTransportMode'];
export type MarketplaceCapabilities = components['schemas']['MarketplaceCapabilities'];
export type ConnectionIssue = components['schemas']['ConnectionIssue'];
export type ConnectionAction = components['schemas']['ConnectionAction'];
export type KnownConnectionAction = components['schemas']['KnownConnectionAction'];
export type Connection = components['schemas']['Connection'];
export type ConnectionReadOnlyChange = components['schemas']['ConnectionReadOnlyChange'];
export type ConnectionList = components['schemas']['ConnectionList'];
export type ConnectionAuthorizationStatus = components['schemas']['ConnectionAuthorizationStatus'];
export type ConnectionAuthorization = components['schemas']['ConnectionAuthorization'];
export type ConnectionAttentionReason = components['schemas']['ConnectionAttentionReason'];
export type KnownConnectionAttentionReason = components['schemas']['KnownConnectionAttentionReason'];
export type ConnectionAttention = components['schemas']['ConnectionAttention'];
export type SaleForwardingStatus = components['schemas']['SaleForwardingStatus'];
export type KnownSaleForwardingStatus = components['schemas']['KnownSaleForwardingStatus'];
export type SaleForwarding = components['schemas']['SaleForwarding'];
export type ConnectionHealthSummary = components['schemas']['ConnectionHealthSummary'];
export type MarketplaceSessionStatus = components['schemas']['MarketplaceSessionStatus'];
export type KnownMarketplaceSessionStatus = components['schemas']['KnownMarketplaceSessionStatus'];
export type MarketplaceSessionLogin = components['schemas']['MarketplaceSessionLogin'];
export type MarketplaceSession = components['schemas']['MarketplaceSession'];
export type MarketplaceSessionList = components['schemas']['MarketplaceSessionList'];
export type SessionCookie = components['schemas']['SessionCookie'];
export type MarketplaceSessionLink = components['schemas']['MarketplaceSessionLink'];
export type ExecutionLocation = components['schemas']['ExecutionLocation'];
export type KnownExecutionLocation = components['schemas']['KnownExecutionLocation'];
export type ConnectionExecution = components['schemas']['ConnectionExecution'];
export type ConnectionExecutionChange = components['schemas']['ConnectionExecutionChange'];
export type DevicePlatform = components['schemas']['DevicePlatform'];
export type PushEnvironment = components['schemas']['PushEnvironment'];
export type DeviceRegistration = components['schemas']['DeviceRegistration'];
export type Device = components['schemas']['Device'];
export type PhoneWorkPurpose = components['schemas']['PhoneWorkPurpose'];
export type KnownPhoneWorkPurpose = components['schemas']['KnownPhoneWorkPurpose'];
export type PhoneRunClaim = components['schemas']['PhoneRunClaim'];
export type PhoneWorkWaitResult = components['schemas']['PhoneWorkWaitResult'];
export type PhoneCall = components['schemas']['PhoneCall'];
export type PhoneRun = components['schemas']['PhoneRun'];
export type PhoneRunResult = components['schemas']['PhoneRunResult'];
export type PhoneCallAnswer = components['schemas']['PhoneCallAnswer'];
export type PhoneRuntime = components['schemas']['PhoneRuntime'];
export type SaleStatus = components['schemas']['SaleStatus'];
export type KnownSaleStatus = components['schemas']['KnownSaleStatus'];
export type SaleSort = components['schemas']['SaleSort'];
export type SaleDetectionSource = components['schemas']['SaleDetectionSource'];
export type KnownSaleDetectionSource = components['schemas']['KnownSaleDetectionSource'];
export type SalesSummary = components['schemas']['SalesSummary'];
export type SalesTotals = components['schemas']['SalesTotals'];
export type MarketplaceSales = components['schemas']['MarketplaceSales'];
export type DelistRunStatus = components['schemas']['DelistRunStatus'];
export type DelistResultState = components['schemas']['DelistResultState'];
export type KnownDelistResultState = components['schemas']['KnownDelistResultState'];
export type DelistResult = components['schemas']['DelistResult'];
export type DelistRun = components['schemas']['DelistRun'];
export type DoubleSale = components['schemas']['DoubleSale'];
export type SaleItem = components['schemas']['SaleItem'];
export type SaleCreateItem = components['schemas']['SaleCreateItem'];
export type SaleAction = components['schemas']['SaleAction'];
export type KnownSaleAction = components['schemas']['KnownSaleAction'];
export type RelistDecision = components['schemas']['RelistDecision'];
export type KnownRelistDecision = components['schemas']['KnownRelistDecision'];
export type RelistOption = components['schemas']['RelistOption'];
export type SaleRelist = components['schemas']['SaleRelist'];
export type SaleFulfillment = components['schemas']['SaleFulfillment'];
export type FulfillmentStage = components['schemas']['FulfillmentStage'];
export type KnownFulfillmentStage = components['schemas']['KnownFulfillmentStage'];
export type SaleShipment = components['schemas']['SaleShipment'];
export type SaleRelistChoice = components['schemas']['SaleRelistChoice'];
export type SaleRelistItemChoice = components['schemas']['SaleRelistItemChoice'];
export type KnownFeeType = components['schemas']['KnownFeeType'];
export type FeeType = components['schemas']['FeeType'];
export type FeeSource = components['schemas']['FeeSource'];
export type FeeLine = components['schemas']['FeeLine'];
export type SaleCreate = components['schemas']['SaleCreate'];
export type Sale = components['schemas']['Sale'];
export type SaleFigure = components['schemas']['SaleFigure'];
export type KnownSaleFigure = components['schemas']['KnownSaleFigure'];
export type SaleFigures = components['schemas']['SaleFigures'];
export type SaleItemPrice = components['schemas']['SaleItemPrice'];
export type SalePage = components['schemas']['SalePage'];
export type ProfitGranularity = components['schemas']['ProfitGranularity'];
export type KnownProfitGranularity = components['schemas']['KnownProfitGranularity'];
export type ProfitPeriod = components['schemas']['ProfitPeriod'];
export type SellerKeepPart = components['schemas']['SellerKeepPart'];
export type SellerKeep = components['schemas']['SellerKeep'];
export type ProfitSummary = components['schemas']['ProfitSummary'];
export type ProfitBucket = components['schemas']['ProfitBucket'];
export type MarketplaceProfit = components['schemas']['MarketplaceProfit'];
export type ProfitGroup = components['schemas']['ProfitGroup'];
export type ProfitRanking = components['schemas']['ProfitRanking'];
export type DeadStockBucket = components['schemas']['DeadStockBucket'];
export type DeadStockItem = components['schemas']['DeadStockItem'];
export type DeadStock = components['schemas']['DeadStock'];
export type ProfitReport = components['schemas']['ProfitReport'];
export type ReportTotals = components['schemas']['ReportTotals'];
export type MonthReport = components['schemas']['MonthReport'];
export type MarketplaceReport = components['schemas']['MarketplaceReport'];
export type YearReport = components['schemas']['YearReport'];
export type CsvExport = components['schemas']['CsvExport'];
export type YearExpenses = components['schemas']['YearExpenses'];
export type MileageTotals = components['schemas']['MileageTotals'];
export type SpendCategory = components['schemas']['SpendCategory'];
export type Expense = components['schemas']['Expense'];
export type ExpenseWrite = components['schemas']['ExpenseWrite'];
export type ExpenseList = components['schemas']['ExpenseList'];
export type MileageRate = components['schemas']['MileageRate'];
export type MileageRateWrite = components['schemas']['MileageRateWrite'];
export type SourcingSpend = components['schemas']['SourcingSpend'];
export type UserTaskKind = components['schemas']['UserTaskKind'];
export type KnownUserTaskKind = components['schemas']['KnownUserTaskKind'];
export type UserTaskStatus = components['schemas']['UserTaskStatus'];
export type UserTaskUrgency = components['schemas']['UserTaskUrgency'];
export type CopyField = components['schemas']['CopyField'];
export type CopyAssist = components['schemas']['CopyAssist'];
export type UserTask = components['schemas']['UserTask'];
export type UserTaskItem = components['schemas']['UserTaskItem'];
export type UserTaskSaleEmailReason = components['schemas']['UserTaskSaleEmailReason'];
export type KnownUserTaskSaleEmailReason = components['schemas']['KnownUserTaskSaleEmailReason'];
export type UserTaskSaleEmail = components['schemas']['UserTaskSaleEmail'];
export type UserTaskCompletion = components['schemas']['UserTaskCompletion'];
export type SaleCorrection = components['schemas']['SaleCorrection'];
export type UserTaskPage = components['schemas']['UserTaskPage'];
export type InviteStatus = components['schemas']['InviteStatus'];
export type KnownInviteStatus = components['schemas']['KnownInviteStatus'];
export type InviteAction = components['schemas']['InviteAction'];
export type KnownInviteAction = components['schemas']['KnownInviteAction'];
export type Invite = components['schemas']['Invite'];
export type InviteList = components['schemas']['InviteList'];
export type InviteCreate = components['schemas']['InviteCreate'];
export type CreatedInvite = components['schemas']['CreatedInvite'];
export type InviteRedeem = components['schemas']['InviteRedeem'];
export type InviteRedemptionStatus = components['schemas']['InviteRedemptionStatus'];
export type KnownInviteRedemptionStatus = components['schemas']['KnownInviteRedemptionStatus'];
export type InviteRedemption = components['schemas']['InviteRedemption'];
export type SaleEmailStatus = components['schemas']['SaleEmailStatus'];
export type KnownSaleEmailStatus = components['schemas']['KnownSaleEmailStatus'];
export type SaleEmailConfirmation = components['schemas']['SaleEmailConfirmation'];
export type SaleEmails = components['schemas']['SaleEmails'];
export type SaleEmailSettingsReplace = components['schemas']['SaleEmailSettingsReplace'];
export type TodayCardKind = components['schemas']['TodayCardKind'];
export type KnownTodayCardKind = components['schemas']['KnownTodayCardKind'];
export type TodayUrgency = components['schemas']['TodayUrgency'];
export type KnownTodayUrgency = components['schemas']['KnownTodayUrgency'];
export type TodayDestination = components['schemas']['TodayDestination'];
export type KnownTodayDestination = components['schemas']['KnownTodayDestination'];
export type TodayAction = components['schemas']['TodayAction'];
export type TodayItem = components['schemas']['TodayItem'];
export type TodayShipment = components['schemas']['TodayShipment'];
export type TodayLocation = components['schemas']['TodayLocation'];
export type TodayDelist = components['schemas']['TodayDelist'];
export type TodayConnection = components['schemas']['TodayConnection'];
export type TodayDrafts = components['schemas']['TodayDrafts'];
export type TodayCard = components['schemas']['TodayCard'];
export type TodayMoneyPeriod = components['schemas']['TodayMoneyPeriod'];
export type TodayMoney = components['schemas']['TodayMoney'];
export type Today = components['schemas']['Today'];
export type TodayOrders = components['schemas']['TodayOrders'];
export type TodayOrder = components['schemas']['TodayOrder'];
export type TodayOrderItem = components['schemas']['TodayOrderItem'];
export type TodayIssue = components['schemas']['TodayIssue'];
export type TodayIssueAction = components['schemas']['TodayIssueAction'];
export type KnownTodayIssueAction = components['schemas']['KnownTodayIssueAction'];
export type TodaySummarySettings = components['schemas']['TodaySummarySettings'];
export type TodaySummarySettingsReplace = components['schemas']['TodaySummarySettingsReplace'];
export type RefreshCadence = components['schemas']['RefreshCadence'];
export type KnownRefreshCadence = components['schemas']['KnownRefreshCadence'];
export type QuietWindow = components['schemas']['QuietWindow'];
export type ListingRefreshSettings = components['schemas']['ListingRefreshSettings'];
export type ListingRefreshSettingsReplace = components['schemas']['ListingRefreshSettingsReplace'];
export type ItemRefresh = components['schemas']['ItemRefresh'];
export type ItemRefreshReplace = components['schemas']['ItemRefreshReplace'];
export type ListingRefreshState = components['schemas']['ListingRefreshState'];
export type KnownListingRefreshState = components['schemas']['KnownListingRefreshState'];
export type ListingRefresh = components['schemas']['ListingRefresh'];
export type PriceDropRuleScope = components['schemas']['PriceDropRuleScope'];
export type KnownPriceDropRuleScope = components['schemas']['KnownPriceDropRuleScope'];
export type PriceDropRule = components['schemas']['PriceDropRule'];
export type PriceDropRuleCreate = components['schemas']['PriceDropRuleCreate'];
export type PriceDropRuleReplace = components['schemas']['PriceDropRuleReplace'];
export type PlannedPriceDropState = components['schemas']['PlannedPriceDropState'];
export type KnownPlannedPriceDropState = components['schemas']['KnownPlannedPriceDropState'];
export type PlannedPriceDrop = components['schemas']['PlannedPriceDrop'];
export type PriceDrops = components['schemas']['PriceDrops'];
export type PriceDropDefaultsBasis = components['schemas']['PriceDropDefaultsBasis'];
export type PriceDropDefaults = components['schemas']['PriceDropDefaults'];
export type PackCheckSettings = components['schemas']['PackCheckSettings'];
export type PackCheckSettingsReplace = components['schemas']['PackCheckSettingsReplace'];
export type StickerSettings = components['schemas']['StickerSettings'];
export type StickerSettingsReplace = components['schemas']['StickerSettingsReplace'];
export type StickerFormat = components['schemas']['StickerFormat'];
export type KnownStickerFormat = components['schemas']['KnownStickerFormat'];
export type LabelCarrier = components['schemas']['LabelCarrier'];
export type KnownLabelCarrier = components['schemas']['KnownLabelCarrier'];
export type LabelFormat = components['schemas']['LabelFormat'];
export type KnownLabelFormat = components['schemas']['KnownLabelFormat'];
export type LabelSource = components['schemas']['LabelSource'];
export type KnownLabelSource = components['schemas']['KnownLabelSource'];
export type PackMatch = components['schemas']['PackMatch'];
export type KnownPackMatch = components['schemas']['KnownPackMatch'];
export type PackLocation = components['schemas']['PackLocation'];
export type PackItem = components['schemas']['PackItem'];
export type PackPulls = components['schemas']['PackPulls'];
export type PackLabel = components['schemas']['PackLabel'];
export type PackLabelPrint = components['schemas']['PackLabelPrint'];
export type PackLabelPrintRecord = components['schemas']['PackLabelPrintRecord'];
export type PackRecord = components['schemas']['PackRecord'];
export type PackOrder = components['schemas']['PackOrder'];
export type PackOrderList = components['schemas']['PackOrderList'];
export type PackLabelRefresh = components['schemas']['PackLabelRefresh'];
export type PackScanVerdict = components['schemas']['PackScanVerdict'];
export type KnownPackScanVerdict = components['schemas']['KnownPackScanVerdict'];
export type PackScan = components['schemas']['PackScan'];
export type PackOrderPack = components['schemas']['PackOrderPack'];
export type PackPhotoAdd = components['schemas']['PackPhotoAdd'];
export type PullScanVerdict = components['schemas']['PullScanVerdict'];
export type KnownPullScanVerdict = components['schemas']['KnownPullScanVerdict'];
export type PullScan = components['schemas']['PullScan'];
export type PullItemScan = components['schemas']['PullItemScan'];
export type PullItem = components['schemas']['PullItem'];
export type PullBin = components['schemas']['PullBin'];
export type PullList = components['schemas']['PullList'];
export type ActivitySource = components['schemas']['ActivitySource'];
export type KnownActivitySource = components['schemas']['KnownActivitySource'];
export type ActivityOutcome = components['schemas']['ActivityOutcome'];
export type KnownActivityOutcome = components['schemas']['KnownActivityOutcome'];
export type ActivityKind = components['schemas']['ActivityKind'];
export type KnownActivityKind = components['schemas']['KnownActivityKind'];
export type ActivityStep = components['schemas']['ActivityStep'];
export type ActivityError = components['schemas']['ActivityError'];
export type ActivityReference = components['schemas']['ActivityReference'];
export type ActivityEntry = components['schemas']['ActivityEntry'];
export type ActivityPage = components['schemas']['ActivityPage'];
export type SaleCheckRunKind = components['schemas']['SaleCheckRunKind'];
export type KnownSaleCheckRunKind = components['schemas']['KnownSaleCheckRunKind'];
export type ActivityHost = components['schemas']['ActivityHost'];
export type KnownActivityHost = components['schemas']['KnownActivityHost'];
export type SaleCheckSummary = components['schemas']['SaleCheckSummary'];
export type SaleDelistStatus = components['schemas']['SaleDelistStatus'];
export type KnownSaleDelistStatus = components['schemas']['KnownSaleDelistStatus'];
export type SaleDelist = components['schemas']['SaleDelist'];
export type SaleExplanation = components['schemas']['SaleExplanation'];
export type SaleCheckHealth = components['schemas']['SaleCheckHealth'];
export type KnownSaleCheckHealth = components['schemas']['KnownSaleCheckHealth'];
export type ConnectionSaleChecks = components['schemas']['ConnectionSaleChecks'];
export type ListingImportStatus = components['schemas']['ListingImportStatus'];
export type KnownListingImportStatus = components['schemas']['KnownListingImportStatus'];
export type ListingImportCounts = components['schemas']['ListingImportCounts'];
export type ListingImport = components['schemas']['ListingImport'];
export type ListingImportMarketplace = components['schemas']['ListingImportMarketplace'];
export type ListingImports = components['schemas']['ListingImports'];
export type ListingImportStart = components['schemas']['ListingImportStart'];
export type ImportMatchReason = components['schemas']['ImportMatchReason'];
export type KnownImportMatchReason = components['schemas']['KnownImportMatchReason'];
export type ListingImportCandidate = components['schemas']['ListingImportCandidate'];
export type ListingImportQuestion = components['schemas']['ListingImportQuestion'];
export type ListingImportQuestions = components['schemas']['ListingImportQuestions'];
export type ImportAnswerKind = components['schemas']['ImportAnswerKind'];
export type ListingImportAnswer = components['schemas']['ListingImportAnswer'];
export type OfferAction = components['schemas']['OfferAction'];
export type KnownOfferAction = components['schemas']['KnownOfferAction'];
export type OfferQuote = components['schemas']['OfferQuote'];
export type OfferResponseStatus = components['schemas']['OfferResponseStatus'];
export type KnownOfferResponseStatus = components['schemas']['KnownOfferResponseStatus'];
export type OfferResponse = components['schemas']['OfferResponse'];
export type OfferResponseError = components['schemas']['OfferResponseError'];
export type Offer = components['schemas']['Offer'];
export type OfferCounterRange = components['schemas']['OfferCounterRange'];
export type OfferAnswer = components['schemas']['OfferAnswer'];
export type OfferCheck = components['schemas']['OfferCheck'];
export type OfferCheckList = components['schemas']['OfferCheckList'];
export type SyncState = components['schemas']['SyncState'];
export type KnownSyncState = components['schemas']['KnownSyncState'];
export type SyncMarketplace = components['schemas']['SyncMarketplace'];
export type SyncStatus = components['schemas']['SyncStatus'];
export type MarketplaceFeature = components['schemas']['MarketplaceFeature'];
export type KnownMarketplaceFeature = components['schemas']['KnownMarketplaceFeature'];
export type MarketplaceFeatures = components['schemas']['MarketplaceFeatures'];
export type MarketplaceFeatureList = components['schemas']['MarketplaceFeatureList'];
export type AppFeatures = components['schemas']['AppFeatures'];
export type AppFeature = components['schemas']['AppFeature'];
export type KnownAppFeature = components['schemas']['KnownAppFeature'];
export type TestMode = components['schemas']['TestMode'];
export type TestModeReplace = components['schemas']['TestModeReplace'];
export type SourcingKit = components['schemas']['SourcingKit'];
export type SourcingInsights = components['schemas']['SourcingInsights'];
export type SourcingInsightGroup = components['schemas']['SourcingInsightGroup'];
export type SourcingKitCall = components['schemas']['SourcingKitCall'];
export type OwnSalesBucket = components['schemas']['OwnSalesBucket'];
export type OwnSalesOnMarketplace = components['schemas']['OwnSalesOnMarketplace'];
export type OwnSalesForCall = components['schemas']['OwnSalesForCall'];
export type SourcingCost = components['schemas']['SourcingCost'];
export type SourcingCostReplace = components['schemas']['SourcingCostReplace'];
export type SourcingMode = components['schemas']['SourcingMode'];
export type KnownSourcingMode = components['schemas']['KnownSourcingMode'];
export type SourcingRunCreate = components['schemas']['SourcingRunCreate'];
export type SourcingRun = components['schemas']['SourcingRun'];
export type SourcingRunCheckout = components['schemas']['SourcingRunCheckout'];
export type SourcingRunSummary = components['schemas']['SourcingRunSummary'];
export type SourcingRunEstimate = components['schemas']['SourcingRunEstimate'];
export type SourcingRunProfit = components['schemas']['SourcingRunProfit'];
export type ScanCreate = components['schemas']['ScanCreate'];
export type ScanImage = components['schemas']['ScanImage'];
export type ScanImageRole = components['schemas']['ScanImageRole'];
export type KnownScanImageRole = components['schemas']['KnownScanImageRole'];
export type ItemScan = components['schemas']['ItemScan'];
export type ScanIdentity = components['schemas']['ScanIdentity'];
export type ScanComparison = components['schemas']['ScanComparison'];
export type ScanComparisonStatus = components['schemas']['ScanComparisonStatus'];
export type KnownScanComparisonStatus = components['schemas']['KnownScanComparisonStatus'];
export type ScanComparisonRead = components['schemas']['ScanComparisonRead'];
export type ScanAskingPrices = components['schemas']['ScanAskingPrices'];
export type ScanSoldPrices = components['schemas']['ScanSoldPrices'];
export type ScanDemand = components['schemas']['ScanDemand'];
export type ScanDemandKind = components['schemas']['ScanDemandKind'];
export type KnownScanDemandKind = components['schemas']['KnownScanDemandKind'];
export type ScanComparisonAnswer = components['schemas']['ScanComparisonAnswer'];
export type ScanComparisonOutcome = components['schemas']['ScanComparisonOutcome'];
export type KnownScanComparisonOutcome = components['schemas']['KnownScanComparisonOutcome'];
export type ScanComparisonStats = components['schemas']['ScanComparisonStats'];
export type ScanPriceQuartiles = components['schemas']['ScanPriceQuartiles'];
export type ScanAiEstimate = components['schemas']['ScanAiEstimate'];
export type ScanFlags = components['schemas']['ScanFlags'];
export type ScanOwnSales = components['schemas']['ScanOwnSales'];
export type ScanCall = components['schemas']['ScanCall'];
export type ScanSourcing = components['schemas']['ScanSourcing'];
export type ScanCallKind = components['schemas']['ScanCallKind'];
export type KnownScanCallKind = components['schemas']['KnownScanCallKind'];
export type ScanPricing = components['schemas']['ScanPricing'];
export type ScanPricingStatus = components['schemas']['ScanPricingStatus'];
export type KnownScanPricingStatus = components['schemas']['KnownScanPricingStatus'];
export type ScanPricingSource = components['schemas']['ScanPricingSource'];
export type KnownScanPricingSource = components['schemas']['KnownScanPricingSource'];
export type ScanMissingSource = components['schemas']['ScanMissingSource'];
export type ScanRealityLine = components['schemas']['ScanRealityLine'];
export type ScanRealityKind = components['schemas']['ScanRealityKind'];
export type KnownScanRealityKind = components['schemas']['KnownScanRealityKind'];
export type ScanConfidence = components['schemas']['ScanConfidence'];
export type KnownScanConfidence = components['schemas']['KnownScanConfidence'];
export type ScanBasis = components['schemas']['ScanBasis'];
export type KnownScanBasis = components['schemas']['KnownScanBasis'];
export type ScanDecision = components['schemas']['ScanDecision'];
export type KnownScanDecision = components['schemas']['KnownScanDecision'];
export type ScanSignal = components['schemas']['ScanSignal'];
export type ScanSignalKind = components['schemas']['ScanSignalKind'];
export type KnownScanSignalKind = components['schemas']['KnownScanSignalKind'];
export type ScanRetail = components['schemas']['ScanRetail'];
export type ScanRetailSource = components['schemas']['ScanRetailSource'];
export type KnownScanRetailSource = components['schemas']['KnownScanRetailSource'];
export type ScanTrend = components['schemas']['ScanTrend'];
export type ScanTrendSource = components['schemas']['ScanTrendSource'];
export type KnownScanTrendSource = components['schemas']['KnownScanTrendSource'];
export type ScanTrendDirection = components['schemas']['ScanTrendDirection'];
export type KnownScanTrendDirection = components['schemas']['KnownScanTrendDirection'];
export type ScanResearch = components['schemas']['ScanResearch'];
export type ScanResearchStatus = components['schemas']['ScanResearchStatus'];
export type KnownScanResearchStatus = components['schemas']['KnownScanResearchStatus'];
export type ScanResearchReputation = components['schemas']['ScanResearchReputation'];
export type KnownScanResearchReputation = components['schemas']['KnownScanResearchReputation'];
export type ScanResearchRetail = components['schemas']['ScanResearchRetail'];
export type ScanResearchResale = components['schemas']['ScanResearchResale'];
export type ScanWebSource = components['schemas']['ScanWebSource'];
export type StorageLocation = components['schemas']['StorageLocation'];
export type StorageLocationPage = components['schemas']['StorageLocationPage'];
export type StorageLocationCreate = components['schemas']['StorageLocationCreate'];
export type StorageLocationReplace = components['schemas']['StorageLocationReplace'];
export type StorageLocationItem = components['schemas']['StorageLocationItem'];
export type StorageLocationDetail = components['schemas']['StorageLocationDetail'];
export type StorageLocationItemsAdd = components['schemas']['StorageLocationItemsAdd'];
export type ClientColor = components['schemas']['ClientColor'];
export type KnownClientColor = components['schemas']['KnownClientColor'];
export type ClientUpdateCadence = components['schemas']['ClientUpdateCadence'];
export type KnownClientUpdateCadence = components['schemas']['KnownClientUpdateCadence'];
export type ClientCodeLetters = components['schemas']['ClientCodeLetters'];
export type ClientPayoutMethod = components['schemas']['ClientPayoutMethod'];
export type Client = components['schemas']['Client'];
export type ClientList = components['schemas']['ClientList'];
export type ClientCreate = components['schemas']['ClientCreate'];
export type ClientReplace = components['schemas']['ClientReplace'];
export type ClientCodeLettersSuggestion = components['schemas']['ClientCodeLettersSuggestion'];
export type ClientPickup = components['schemas']['ClientPickup'];
export type ClientPickupList = components['schemas']['ClientPickupList'];
export type ClientPickupCreate = components['schemas']['ClientPickupCreate'];
export type ClientPickupReplace = components['schemas']['ClientPickupReplace'];
export type ItemsOwnerSet = components['schemas']['ItemsOwnerSet'];
export type ItemsOwnerResult = components['schemas']['ItemsOwnerResult'];
export type ClientNextCodeSet = components['schemas']['ClientNextCodeSet'];
export type ItemClientCodeSet = components['schemas']['ItemClientCodeSet'];
export type ClientAgreementContentType = components['schemas']['ClientAgreementContentType'];
export type KnownClientAgreementContentType = components['schemas']['KnownClientAgreementContentType'];
export type ClientAgreementPage = components['schemas']['ClientAgreementPage'];
export type ClientAgreement = components['schemas']['ClientAgreement'];
export type ClientAgreementPageAdd = components['schemas']['ClientAgreementPageAdd'];
export type ClientAgreementReplace = components['schemas']['ClientAgreementReplace'];
export type ClientAgreementPageContent = components['schemas']['ClientAgreementPageContent'];
export type PickupStage = components['schemas']['PickupStage'];
export type KnownPickupStage = components['schemas']['KnownPickupStage'];
export type PickupItemState = components['schemas']['PickupItemState'];
export type KnownPickupItemState = components['schemas']['KnownPickupItemState'];
export type PickupItemStage = components['schemas']['PickupItemStage'];
export type KnownPickupItemStage = components['schemas']['KnownPickupItemStage'];
export type PickupTally = components['schemas']['PickupTally'];
export type PickupClockPickup = components['schemas']['PickupClockPickup'];
export type PickupClockItem = components['schemas']['PickupClockItem'];
export type PickupClock = components['schemas']['PickupClock'];
export type PickupClockPickupDetail = components['schemas']['PickupClockPickupDetail'];
export type ItemReturn = components['schemas']['ItemReturn'];
export type ItemReturnOutcome = components['schemas']['ItemReturnOutcome'];
export type KnownItemReturnOutcome = components['schemas']['KnownItemReturnOutcome'];
export type ItemReturnListing = components['schemas']['ItemReturnListing'];
export type ItemReturnResult = components['schemas']['ItemReturnResult'];
export type TodayPickup = components['schemas']['TodayPickup'];
export type ConsignmentReturnPolicy = components['schemas']['ConsignmentReturnPolicy'];
export type KnownConsignmentReturnPolicy = components['schemas']['KnownConsignmentReturnPolicy'];
export type ConsignmentTerms = components['schemas']['ConsignmentTerms'];
export type ConsignmentTermsList = components['schemas']['ConsignmentTermsList'];
export type ConsignmentTermsCreate = components['schemas']['ConsignmentTermsCreate'];
export type ConsignmentLineKind = components['schemas']['ConsignmentLineKind'];
export type KnownConsignmentLineKind = components['schemas']['KnownConsignmentLineKind'];
export type ConsignmentLineBasis = components['schemas']['ConsignmentLineBasis'];
export type KnownConsignmentLineBasis = components['schemas']['KnownConsignmentLineBasis'];
export type ConsignmentLine = components['schemas']['ConsignmentLine'];
export type ConsignmentLinePayout = components['schemas']['ConsignmentLinePayout'];
export type StatementMonth = components['schemas']['StatementMonth'];
export type SaleSplit = components['schemas']['SaleSplit'];
export type SitePayoutWrite = components['schemas']['SitePayoutWrite'];
export type StatementStatus = components['schemas']['StatementStatus'];
export type KnownStatementStatus = components['schemas']['KnownStatementStatus'];
export type StatementPayBlocker = components['schemas']['StatementPayBlocker'];
export type KnownStatementPayBlocker = components['schemas']['KnownStatementPayBlocker'];
export type StatementTotals = components['schemas']['StatementTotals'];
export type StatementPayout = components['schemas']['StatementPayout'];
export type ClientStatementSummary = components['schemas']['ClientStatementSummary'];
export type ClientStatementList = components['schemas']['ClientStatementList'];
export type ClientStatement = components['schemas']['ClientStatement'];
export type StatementPayment = components['schemas']['StatementPayment'];
export type StatementPayoutCorrection = components['schemas']['StatementPayoutCorrection'];
export type Payday = components['schemas']['Payday'];
export type PaydayClient = components['schemas']['PaydayClient'];
export type TakeHome = components['schemas']['TakeHome'];
export type SuppliesLog = components['schemas']['SuppliesLog'];
export type Backup = components['schemas']['Backup'];
export type BackupFile = components['schemas']['BackupFile'];
export type BackupPhoto = components['schemas']['BackupPhoto'];
export type BackupAgreementPage = components['schemas']['BackupAgreementPage'];
export type ClientUpdateChannel = components['schemas']['ClientUpdateChannel'];
export type KnownClientUpdateChannel = components['schemas']['KnownClientUpdateChannel'];
export type ClientUpdateSentVia = components['schemas']['ClientUpdateSentVia'];
export type KnownClientUpdateSentVia = components['schemas']['KnownClientUpdateSentVia'];
export type ClientUpdateDue = components['schemas']['ClientUpdateDue'];
export type ClientUpdateSent = components['schemas']['ClientUpdateSent'];
export type ClientUpdateReach = components['schemas']['ClientUpdateReach'];
export type ClientUpdateEmail = components['schemas']['ClientUpdateEmail'];
export type ClientUpdateFacts = components['schemas']['ClientUpdateFacts'];
export type ClientUpdateSummary = components['schemas']['ClientUpdateSummary'];
export type ClientUpdateList = components['schemas']['ClientUpdateList'];
export type ClientUpdate = components['schemas']['ClientUpdate'];
export type ClientUpdateChannelSet = components['schemas']['ClientUpdateChannelSet'];
export type ClientUpdateSentCreate = components['schemas']['ClientUpdateSentCreate'];
export type DescriptionStyleLayout = components['schemas']['DescriptionStyleLayout'];
export type SameItemAnswer = components['schemas']['SameItemAnswer'];
export type SameItemUndone = components['schemas']['SameItemUndone'];
export type ScanPrices = components['schemas']['ScanPrices'];
export type ResponseDefaultError = components['responses']['DefaultError'];
export type ResponseBadRequest = components['responses']['BadRequest'];
export type ResponseNotFound = components['responses']['NotFound'];
export type ResponseConflict = components['responses']['Conflict'];
export type ResponseValidationFailed = components['responses']['ValidationFailed'];
export type ResponsePayloadTooLarge = components['responses']['PayloadTooLarge'];
export type ResponseQuotaExceeded = components['responses']['QuotaExceeded'];
export type ResponseRateLimited = components['responses']['RateLimited'];
export type ResponseServiceUnavailable = components['responses']['ServiceUnavailable'];
export type ResponseListingOperationAccepted = components['responses']['ListingOperationAccepted'];
export type ParameterIdempotencyKey = components['parameters']['IdempotencyKey'];
export type ParameterCursor = components['parameters']['Cursor'];
export type ParameterLimit = components['parameters']['Limit'];
export type ParameterItemId = components['parameters']['ItemId'];
export type ParameterPhotoId = components['parameters']['PhotoId'];
export type ParameterSessionId = components['parameters']['SessionId'];
export type ParameterBatchId = components['parameters']['BatchId'];
export type ParameterHaulId = components['parameters']['HaulId'];
export type ParameterAnalysisId = components['parameters']['AnalysisId'];
export type ParameterListingId = components['parameters']['ListingId'];
export type ParameterOperationId = components['parameters']['OperationId'];
export type ParameterAuthorizationId = components['parameters']['AuthorizationId'];
export type ParameterSaleId = components['parameters']['SaleId'];
export type ParameterTaskId = components['parameters']['TaskId'];
export type ParameterOfferId = components['parameters']['OfferId'];
export type ParameterInviteId = components['parameters']['InviteId'];
export type ParameterMarketplacePath = components['parameters']['MarketplacePath'];
export type ParameterInstallationId = components['parameters']['InstallationId'];
export type ParameterRunId = components['parameters']['RunId'];
export type ParameterCallIndex = components['parameters']['CallIndex'];
export type ParameterImportId = components['parameters']['ImportId'];
export type ParameterQuestionId = components['parameters']['QuestionId'];
export type ParameterScanId = components['parameters']['ScanId'];
export type ParameterComparisonId = components['parameters']['ComparisonId'];
export type ParameterExpenseId = components['parameters']['ExpenseId'];
export type ParameterReportYear = components['parameters']['ReportYear'];
export type ParameterPriceDropRuleId = components['parameters']['PriceDropRuleId'];
export type ParameterStorageLocationId = components['parameters']['StorageLocationId'];
export type ParameterClientId = components['parameters']['ClientId'];
export type ParameterPickupId = components['parameters']['PickupId'];
export type ParameterAgreementPageId = components['parameters']['AgreementPageId'];
export type ParameterPickupClockClientId = components['parameters']['PickupClockClientId'];
export type ParameterTodayTimeZone = components['parameters']['TodayTimeZone'];
export type ParameterConsignmentTermsId = components['parameters']['ConsignmentTermsId'];
export type ParameterStatementMonthPath = components['parameters']['StatementMonthPath'];
export type ParameterStatementMonthQuery = components['parameters']['StatementMonthQuery'];
export type ParameterSellerTimeZone = components['parameters']['SellerTimeZone'];
export type ParameterClientUpdateSentId = components['parameters']['ClientUpdateSentId'];
export type ParameterPullTimeZone = components['parameters']['PullTimeZone'];
export type $defs = Record<string, never>;
export interface operations {
    getLiveness: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The process is running. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthLive"];
                };
            };
        };
    };
    getReadiness: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Ready. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthReady"];
                };
            };
            /** @description Not ready; at least one check is unavailable. */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthReady"];
                };
            };
        };
    };
    deleteAccount: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The account is deleted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AccountDeletion"];
                };
            };
            /**
             * @description The account has other members, so it cannot be deleted with this person
             *     (`forbidden`); they must leave first.
             */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    getProfile: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Profile"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    replaceProfile: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ProfileReplace"];
            };
        };
        responses: {
            /** @description The saved profile. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Profile"];
                };
            };
            /** @description The person may not change the account's business name (`forbidden`). */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getDescriptionStyle: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The listing layout. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DescriptionStyle"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    replaceDescriptionStyle: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DescriptionStyleReplace"];
            };
        };
        responses: {
            /** @description The saved listing layout. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DescriptionStyle"];
                };
            };
            /** @description The person may not change the account's listing layout (`forbidden`). */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listItems: {
        parameters: {
            query?: {
                /**
                 * @description Only items in one of these statuses. An item given back to its client (`returnedOn`)
                 *     is not stock, so it is in none of `draft`, `ready`, and `listed`, whatever its own
                 *     `status` says; without this filter it is listed like any other item. The filter goes
                 *     by the stored status, so `shipped` picks the items whose sale shipped, which the
                 *     answer reports as `sold` (`KnownItemStatus`).
                 */
                status?: components["schemas"]["KnownItemStatus"][];
                /** @description Free-text search over the client code, SKU, title, brand, and keywords. */
                q?: string;
                /**
                 * @description Only items with a listing on this marketplace that is not ended or sold (a draft
                 *     listing, or one being published, counts).
                 */
                marketplace?: components["schemas"]["KnownMarketplace"];
                /** @description Only items of this brand (exact, ignoring case). */
                brand?: string;
                /**
                 * @description `true`: only items that need the seller, those with a listing whose newest change
                 *     (not counting canceled ones) failed or waits for the seller to finish a step.
                 */
                attention?: boolean;
                /**
                 * @description Only items of this kind: `unsorted` for "To sort", `own` for "My own", `client` for
                 *     every client's items.
                 */
                ownership?: components["schemas"]["KnownItemOwnership"];
                /** @description Only this client's items. An id that is no client of the account matches nothing. */
                clientId?: components["schemas"]["Id"];
                /** @description Only the items that came in this pickup. */
                pickupId?: components["schemas"]["Id"];
                /** @description The order; `added_newest` when omitted. */
                sort?: components["schemas"]["ItemSort"];
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /**
                 * @description Only items up to and including the place this cursor names: a `nextCursor` this list
                 *     answered with before. With `cursor` it asks for the items between the two as they
                 *     are now, so a client can read again a page it already shows, where it stands,
                 *     without reading the list from the top. When more items are there now than `limit`,
                 *     the answer has a `nextCursor` to go on from, with the same `until`. Like `cursor`,
                 *     it belongs to the list it was issued for.
                 */
                until?: string;
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
                /**
                 * @description `true`: the answer also says how many items the filters leave in all (`total`).
                 *     Without it the answer has no `total`, as before this parameter existed.
                 */
                includeTotal?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of items. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            default: components["responses"]["DefaultError"];
        };
    };
    createItem: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ItemCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Item"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getItem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Item"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceItem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ItemReplace"];
            };
        };
        responses: {
            /** @description The updated item. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Item"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deleteItem: {
        parameters: {
            query?: {
                /**
                 * @description `true`: remove the item from Listora only. Its live listings stay up on their
                 *     marketplaces, and Listora stops tracking them.
                 */
                leaveListings?: boolean;
            };
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    waitForItemChange: {
        parameters: {
            query: {
                /** @description The `token` of the previous answer. */
                after?: string;
                /** @description The longest the answer may take. */
                waitSeconds: number;
            };
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Whether the item's operations changed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemChangeWaitResult"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getItemBySku: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description The item's SKU, for example `AJ-000184` (from a scanned label). */
                sku: components["schemas"]["Sku"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item that owns this SKU. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Item"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    createUploadSession: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UploadSessionCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadSession"];
                };
            };
            413: components["responses"]["PayloadTooLarge"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getUploadSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                sessionId: components["parameters"]["SessionId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The session. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UploadSession"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    addItemPhoto: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PhotoCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Photo"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    reorderItemPhotos: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PhotoOrder"];
            };
        };
        responses: {
            /** @description The photos in their new order. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PhotoList"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deleteItemPhoto: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
                photoId: components["parameters"]["PhotoId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    updateItemPhoto: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
                photoId: components["parameters"]["PhotoId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PhotoUpdate"];
            };
        };
        responses: {
            /** @description The updated photo. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Photo"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    startItemAnalysis: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The analysis for the current photo set (new or existing). */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Analysis"];
                };
            };
            402: components["responses"]["QuotaExceeded"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["DefaultError"];
        };
    };
    getAnalysis: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                analysisId: components["parameters"]["AnalysisId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The analysis. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Analysis"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    escalateAnalysis: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                analysisId: components["parameters"]["AnalysisId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The premium analysis. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Analysis"];
                };
            };
            402: components["responses"]["QuotaExceeded"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["DefaultError"];
        };
    };
    applyAnalysis: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                analysisId: components["parameters"]["AnalysisId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AnalysisApply"];
            };
        };
        responses: {
            /** @description The updated item. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Item"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    createItemBatch: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemBatch"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    getItemBatch: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batchId: components["parameters"]["BatchId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The batch. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemBatch"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    addItemBatchItem: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                batchId: components["parameters"]["BatchId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ItemBatchItemCreate"];
            };
        };
        responses: {
            /** @description The item already at that position. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemBatchItem"];
                };
            };
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemBatchItem"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    submitItemBatchItem: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                batchId: components["parameters"]["BatchId"];
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ItemBatchItemSubmit"];
            };
        };
        responses: {
            /** @description The item, as it is now. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemBatchItem"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceItemBatchInteraction: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                batchId: components["parameters"]["BatchId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ItemBatchInteractionReplace"];
            };
        };
        responses: {
            /** @description The batch. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemBatch"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listHauls: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of hauls. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HaulPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            default: components["responses"]["DefaultError"];
        };
    };
    createHaul: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["HaulCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Haul"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getHaul: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                haulId: components["parameters"]["HaulId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The haul. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Haul"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceHaul: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                haulId: components["parameters"]["HaulId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["HaulReplace"];
            };
        };
        responses: {
            /** @description The updated haul. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Haul"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    addHaulItems: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                haulId: components["parameters"]["HaulId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["HaulItemsAdd"];
            };
        };
        responses: {
            /** @description The haul with the items in it. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Haul"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    removeHaulItem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                haulId: components["parameters"]["HaulId"];
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The haul without the item. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Haul"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    getUsage: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Quota use for the current period. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Usage"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    interpretVoiceCorrection: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["VoiceCorrectionRequest"];
            };
        };
        responses: {
            /** @description The proposed changes, possibly none. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["VoiceCorrection"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["DefaultError"];
        };
    };
    getItemMarketplacePrefill: {
        parameters: {
            query?: {
                category?: string;
                department?: string;
                sizeLabel?: string;
                sizeSystem?: string;
                brand?: string;
                condition?: string;
                colors?: string;
                materials?: string;
            };
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item's pre-fill on each marketplace. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemMarketplacePrefill"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    answerItemMarketplacePrefill: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PrefillAnswer"];
            };
        };
        responses: {
            /** @description The item's pre-fill with the answer. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemMarketplacePrefill"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getItemPricing: {
        parameters: {
            query?: {
                /**
                 * @description What the seller expects to pay for shipping, in cents of the item's currency.
                 *     Added to every floor. Defaults to 0 (the buyer pays shipping).
                 */
                shippingCents?: number;
                /**
                 * @description The least profit the seller accepts on this item, in cents of the item's currency.
                 *     Added to every floor. Defaults to 0 (break even).
                 */
                minimumProfitCents?: number;
            };
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Price suggestions. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PricingSuggestion"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    listItemListings: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item's listings. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ListingList"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    createListing: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ListingCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Listing"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    linkItemListing: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ListingLinkCreate"];
            };
        };
        responses: {
            /** @description Linked. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Listing"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getItemMarketplaceCategories: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item's categories on the marketplace. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MarketplaceCategories"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    importSharedListing: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SharedListingImport"];
            };
        };
        responses: {
            /** @description Created and linked. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SharedListingImportResult"];
                };
            };
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listListings: {
        parameters: {
            query?: {
                marketplace?: components["schemas"]["KnownMarketplace"];
                status?: components["schemas"]["KnownListingStatus"][];
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of listings. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ListingPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            default: components["responses"]["DefaultError"];
        };
    };
    getListing: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The listing. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Listing"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceListingDraft: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ListingVariantReplace"];
            };
        };
        responses: {
            /** @description The updated listing. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Listing"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    publishListing: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            202: components["responses"]["ListingOperationAccepted"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    reviseListing: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ListingVariantReplace"];
            };
        };
        responses: {
            202: components["responses"]["ListingOperationAccepted"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    changeListingPrice: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ListingPriceChange"];
            };
        };
        responses: {
            202: components["responses"]["ListingOperationAccepted"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    endListing: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ListingEnd"];
            };
        };
        responses: {
            202: components["responses"]["ListingOperationAccepted"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    relistListing: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            202: components["responses"]["ListingOperationAccepted"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    verifyListing: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            202: components["responses"]["ListingOperationAccepted"];
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    undoSameItemAnswer: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                listingId: components["parameters"]["ListingId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item the listing is now. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SameItemUndone"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    listFailedPosts: {
        parameters: {
            query?: {
                itemId?: components["schemas"]["Id"];
                listingId?: components["schemas"]["Id"];
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of listings that did not go through. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FailedPostPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            default: components["responses"]["DefaultError"];
        };
    };
    listOperations: {
        parameters: {
            query?: {
                itemId?: components["schemas"]["Id"];
                listingId?: components["schemas"]["Id"];
                status?: components["schemas"]["KnownOperationStatus"][];
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of operations. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OperationPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            default: components["responses"]["DefaultError"];
        };
    };
    getOperation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The operation. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Operation"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    listOperationEvents: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of events. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OperationEventPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    retryOperation: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The queued operation. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Operation"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    tryOperationNow: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The operation, due now. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Operation"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    cancelOperation: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The canceled operation. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Operation"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    listConnections: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Every marketplace and its connection state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConnectionList"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    getConnection: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The connection. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Connection"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    disconnectConnection: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The connection, now `not_connected`. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Connection"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    startConnectionAuthorization: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConnectionAuthorization"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    getConnectionAuthorization: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
                authorizationId: components["parameters"]["AuthorizationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The authorization attempt. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConnectionAuthorization"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    handleConnectionCallback: {
        parameters: {
            query?: {
                /**
                 * @description The attempt's `state`. Not marked required: a marketplace's "declined" redirect may
                 *     come without it, and that still has to reach the app.
                 */
                state?: string;
                /** @description Authorization code; absent when the user declined. */
                code?: string;
                /** @description OAuth error code, for example `access_denied`. */
                error?: string;
                error_description?: string;
            };
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Redirect to the app. */
            302: {
                headers: {
                    /** @description An app URL with the `listora` scheme. */
                    Location: string;
                    [name: string]: unknown;
                };
                content?: never;
            };
            default: components["responses"]["DefaultError"];
        };
    };
    requestConnectionCheck: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The check is queued. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Connection"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    setConnectionExecution: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConnectionExecutionChange"];
            };
        };
        responses: {
            /** @description The connection. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Connection"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    setConnectionReadOnly: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConnectionReadOnlyChange"];
            };
        };
        responses: {
            /** @description The connection. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Connection"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getConnectionHealth: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConnectionHealthSummary"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    listMarketplaceSessions: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Every marketplace linked by signing in, and its state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MarketplaceSessionList"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    getMarketplaceSession: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The marketplace's state. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MarketplaceSession"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    linkMarketplaceSession: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                marketplace: components["parameters"]["MarketplacePath"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MarketplaceSessionLink"];
            };
        };
        responses: {
            /** @description Stored; the session is being checked. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MarketplaceSession"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listSales: {
        parameters: {
            query?: {
                /** @description Only sales whose order contains this item. */
                itemId?: components["schemas"]["Id"];
                status?: components["schemas"]["KnownSaleStatus"][];
                /**
                 * @description Only sales with a delist run in one of these statuses; for example
                 *     `in_progress` and `needs_attention` for the home screen's banner.
                 */
                delistStatus?: components["schemas"]["DelistRunStatus"][];
                /** @description The order; `sold_newest` when omitted. */
                sort?: components["schemas"]["SaleSort"];
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of sales. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SalePage"];
                };
            };
            400: components["responses"]["BadRequest"];
            default: components["responses"]["DefaultError"];
        };
    };
    createSale: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaleCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getSalesSummary: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The seller's sales. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SalesSummary"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    getSale: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The sale. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    correctSale: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaleFigures"];
            };
        };
        responses: {
            /** @description The sale as it is now. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    confirmSale: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The sale, now `confirmed`. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    markSaleShipped: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaleShipment"];
            };
        };
        responses: {
            /** @description The sale, now `shipped`. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    markSalePacked: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The sale, now packed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    undoSalePacked: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The sale, to pack again. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    undoSaleShipped: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The sale, not shipped. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    cancelSale: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The sale, now `canceled`. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    recordSaleReturn: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The sale, now `returned`. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    decideSaleRelist: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaleRelistChoice"];
            };
        };
        responses: {
            /** @description The sale with the decisions recorded. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Sale"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getProfit: {
        parameters: {
            query: {
                /** @description The period's first day in `timeZone`. */
                from: string;
                /** @description The period's last day in `timeZone` (inclusive). */
                to: string;
                /** @description The seller's IANA time zone, for example `America/New_York`. */
                timeZone: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The period's report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ProfitReport"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getYearReport: {
        parameters: {
            query: {
                /** @description The calendar year. */
                year: number;
                /** @description The seller's IANA time zone, for example `America/New_York`; days are counted in it. */
                timeZone: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The year's report. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["YearReport"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    exportSales: {
        parameters: {
            query: {
                /** @description The calendar year. */
                year: number;
                /** @description The seller's IANA time zone, for example `America/New_York`; days are counted in it. */
                timeZone: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The year's sales as a CSV file. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CsvExport"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    exportInventory: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days are counted in it. */
                timeZone: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The inventory as a CSV file. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CsvExport"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    exportExpenses: {
        parameters: {
            query: {
                /** @description The calendar year. */
                year: components["parameters"]["ReportYear"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The year's expenses as a CSV file. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CsvExport"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listExpenses: {
        parameters: {
            query: {
                /** @description The calendar year. */
                year: components["parameters"]["ReportYear"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The year's expenses. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ExpenseList"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    createExpense: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ExpenseWrite"];
            };
        };
        responses: {
            /** @description Recorded. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Expense"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceExpense: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                expenseId: components["parameters"]["ExpenseId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ExpenseWrite"];
            };
        };
        responses: {
            /** @description The changed expense. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Expense"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deleteExpense: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                expenseId: components["parameters"]["ExpenseId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    getMileageRate: {
        parameters: {
            query: {
                /** @description The calendar year. */
                year: components["parameters"]["ReportYear"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The year's rate. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MileageRate"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    setMileageRate: {
        parameters: {
            query: {
                /** @description The calendar year. */
                year: components["parameters"]["ReportYear"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MileageRateWrite"];
            };
        };
        responses: {
            /** @description The year's rate. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MileageRate"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listTasks: {
        parameters: {
            query?: {
                status?: components["schemas"]["UserTaskStatus"][];
                itemId?: components["schemas"]["Id"];
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of tasks. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserTaskPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            default: components["responses"]["DefaultError"];
        };
    };
    getTask: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                taskId: components["parameters"]["TaskId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The task. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserTask"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    completeTask: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                taskId: components["parameters"]["TaskId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["UserTaskCompletion"];
            };
        };
        responses: {
            /** @description The completed task. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserTask"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    dismissTask: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                taskId: components["parameters"]["TaskId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The dismissed task. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["UserTask"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    listInvites: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The account's invites. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["InviteList"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    createInvite: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["InviteCreate"];
            };
        };
        responses: {
            /** @description The invite and its code. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CreatedInvite"];
                };
            };
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    revokeInvite: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                inviteId: components["parameters"]["InviteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The revoked invite. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Invite"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    restoreInvite: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                inviteId: components["parameters"]["InviteId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The restored invite. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Invite"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    redeemInvite: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["InviteRedeem"];
            };
        };
        responses: {
            /** @description The invite is the email's; the invitee signs in next. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["InviteRedemption"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            default: components["responses"]["DefaultError"];
        };
    };
    getSaleEmails: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The account's sale email forwarding. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SaleEmails"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    replaceSaleEmailSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SaleEmailSettingsReplace"];
            };
        };
        responses: {
            /** @description The account's sale email forwarding, with the saved setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SaleEmails"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getToday: {
        parameters: {
            query?: {
                /**
                 * @description The seller's IANA time zone, for example `America/New_York`: it says what day it is for
                 *     them, which a pickup's days left count from. Left out, the zone the morning summary's
                 *     setting keeps, and UTC until the app has saved one.
                 */
                timeZone?: components["parameters"]["TodayTimeZone"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The summary as of `generatedAt`. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Today"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getTodaySettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TodaySummarySettings"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    replaceTodaySettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TodaySummarySettingsReplace"];
            };
        };
        responses: {
            /** @description The saved setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TodaySummarySettings"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getListingRefreshSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ListingRefreshSettings"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    replaceListingRefreshSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ListingRefreshSettingsReplace"];
            };
        };
        responses: {
            /** @description The saved setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ListingRefreshSettings"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getItemRefresh: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item's refresh. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemRefresh"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceItemRefresh: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ItemRefreshReplace"];
            };
        };
        responses: {
            /** @description The item's refresh. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemRefresh"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listPriceDrops: {
        parameters: {
            query?: {
                /** @description Only the rule that applies to this item, and its listings' drops. */
                itemId?: components["schemas"]["Id"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The rules and the planned drops. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PriceDrops"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    getPriceDropDefaults: {
        parameters: {
            query?: {
                itemId?: components["schemas"]["Id"];
                brand?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The defaults. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PriceDropDefaults"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    createPriceDropRule: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PriceDropRuleCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PriceDropRule"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    replacePriceDropRule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                ruleId: components["parameters"]["PriceDropRuleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PriceDropRuleReplace"];
            };
        };
        responses: {
            /** @description The saved rule. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PriceDropRule"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deletePriceDropRule: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                ruleId: components["parameters"]["PriceDropRuleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    getPackCheckSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackCheckSettings"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    replacePackCheckSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PackCheckSettingsReplace"];
            };
        };
        responses: {
            /** @description The saved setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackCheckSettings"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getStickerSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StickerSettings"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    replaceStickerSettings: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StickerSettingsReplace"];
            };
        };
        responses: {
            /** @description The saved setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StickerSettings"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listPackOrders: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The orders. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackOrderList"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    refreshPackLabels: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The reads asked for. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackLabelRefresh"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    checkPackScan: {
        parameters: {
            query?: {
                /** @description What the camera read from the shipping label, or the number the seller typed. */
                label?: string;
                /** @description What the camera read from the item's sticker. */
                sticker?: string;
                /** @description The order being packed. */
                saleId?: components["schemas"]["Id"];
                /**
                 * @description `true` from a client that packs an order whose items were all pulled from the shelf
                 *     with its label alone (`PackOrderPack.usePulls`): the match is then `matchedBy` `pull`.
                 *     A client that sends none is answered as before pulls existed.
                 */
                usePulls?: boolean;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description What the scan means. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackScan"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getPackOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The order. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackOrder"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    packOrder: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PackOrderPack"];
            };
        };
        responses: {
            /** @description The order, packed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackOrder"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    unpackOrder: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The order, not packed. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackOrder"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    recordLabelPrint: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PackLabelPrintRecord"];
            };
        };
        responses: {
            /** @description The order, with the print recorded. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackOrder"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    addPackPhoto: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PackPhotoAdd"];
            };
        };
        responses: {
            /** @description The order, with its photo. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackOrder"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    removePackPhoto: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The order, without a photo. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PackOrder"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    listPullItems: {
        parameters: {
            query?: {
                /**
                 * @description The seller's IANA time zone, for example `America/New_York`: the day an item sold is named
                 *     on their calendar (`Sold on Depop on Dec 15`). Left out, the zone the morning summary's
                 *     setting keeps, and UTC until the app has saved one.
                 */
                timeZone?: components["parameters"]["PullTimeZone"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The items to pull. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PullList"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    pullItem: {
        parameters: {
            query?: {
                /**
                 * @description The seller's IANA time zone, for example `America/New_York`: the day an item sold is named
                 *     on their calendar (`Sold on Depop on Dec 15`). Left out, the zone the morning summary's
                 *     setting keeps, and UTC until the app has saved one.
                 */
                timeZone?: components["parameters"]["PullTimeZone"];
            };
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PullItemScan"];
            };
        };
        responses: {
            /** @description What the scan means, and whether it pulled the item. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PullScan"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    checkPull: {
        parameters: {
            query: {
                /** @description What the camera read from the item's sticker, or the code the seller typed. */
                code: string;
                /**
                 * @description The seller's IANA time zone, for example `America/New_York`: the day an item sold is named
                 *     on their calendar (`Sold on Depop on Dec 15`). Left out, the zone the morning summary's
                 *     setting keeps, and UTC until the app has saved one.
                 */
                timeZone?: components["parameters"]["PullTimeZone"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Where the item stands. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PullScan"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    putBackItem: {
        parameters: {
            query?: {
                /**
                 * @description The seller's IANA time zone, for example `America/New_York`: the day an item sold is named
                 *     on their calendar (`Sold on Depop on Dec 15`). Left out, the zone the morning summary's
                 *     setting keeps, and UTC until the app has saved one.
                 */
                timeZone?: components["parameters"]["PullTimeZone"];
            };
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item, to pull again. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PullScan"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    registerDevice: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                /** @description The app installation's id, which it keeps in its Keychain. */
                installationId: components["parameters"]["InstallationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DeviceRegistration"];
            };
        };
        responses: {
            /** @description The device. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Device"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    claimPhoneRun: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PhoneRunClaim"];
            };
        };
        responses: {
            /** @description The claimed run, or none. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PhoneRunResult"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    waitForPhoneWork: {
        parameters: {
            query: {
                /** @description The app installation's id, which it keeps in its Keychain. */
                installationId: components["schemas"]["Id"];
                /** @description The longest the answer may take. */
                waitSeconds: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Whether work may be ready. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PhoneWorkWaitResult"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getPhoneRuntime: {
        parameters: {
            query?: {
                /** @description The digest of the runtime the app already runs. */
                have?: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The runtime, or only its digest when the app has it. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PhoneRuntime"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    answerPhoneCall: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                runId: components["parameters"]["RunId"];
                /** @description The call's place in its run, from 0 (path parameters are text). */
                index: components["parameters"]["CallIndex"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["PhoneCallAnswer"];
            };
        };
        responses: {
            /** @description The run's next call, or none. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PhoneRunResult"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    listItemActivity: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of the item's activity. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActivityPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    listRemovalActivity: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of the removals. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActivityPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            default: components["responses"]["DefaultError"];
        };
    };
    listOperationActivity: {
        parameters: {
            query?: {
                /** @description Opaque cursor from a previous page's `nextCursor`. Omit for the first page. */
                cursor?: components["parameters"]["Cursor"];
                /** @description Page size. */
                limit?: components["parameters"]["Limit"];
            };
            header?: never;
            path: {
                operationId: components["parameters"]["OperationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description A page of the operation's activity. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ActivityPage"];
                };
            };
            400: components["responses"]["BadRequest"];
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    getSaleExplanation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The explanation. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SaleExplanation"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    listListingImports: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The marketplaces and their newest imports. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ListingImports"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    startListingImport: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ListingImportStart"];
            };
        };
        responses: {
            /** @description The import started. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ListingImport"];
                };
            };
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getListingImport: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                importId: components["parameters"]["ImportId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The import. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ListingImport"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    listListingImportQuestions: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                importId: components["parameters"]["ImportId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The open questions. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ListingImportQuestions"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    answerListingImportQuestion: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                importId: components["parameters"]["ImportId"];
                questionId: components["parameters"]["QuestionId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ListingImportAnswer"];
            };
        };
        responses: {
            /** @description The import, with the answer counted. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ListingImport"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listOfferChecks: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The reads. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OfferCheckList"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    requestOfferChecks: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The reads, with the ones now waiting for the iPhone. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OfferCheckList"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    getOffer: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                offerId: components["parameters"]["OfferId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The offer. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Offer"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    getOfferQuote: {
        parameters: {
            query: {
                priceCents: number;
            };
            header?: never;
            path: {
                offerId: components["parameters"]["OfferId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The estimate. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OfferQuote"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    answerOffer: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                offerId: components["parameters"]["OfferId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OfferAnswer"];
            };
        };
        responses: {
            /** @description The answer, waiting for the iPhone. */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OfferResponse"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getSyncStatus: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The marketplaces' syncs. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SyncStatus"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    requestSync: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The marketplaces' syncs, with the reads now asked for. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SyncStatus"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    listMarketplaceFeatures: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Every marketplace, each with its verified features. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MarketplaceFeatureList"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    setTestMode: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["TestModeReplace"];
            };
        };
        responses: {
            /** @description Every marketplace's features under the saved setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MarketplaceFeatureList"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getSourcingKit: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The sourcing kit. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SourcingKit"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    getSourcingCost: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Where the household sources. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SourcingCost"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    replaceSourcingCost: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SourcingCostReplace"];
            };
        };
        responses: {
            /** @description The saved setting. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SourcingCost"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    createSourcingRun: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SourcingRunCreate"];
            };
        };
        responses: {
            /** @description Started. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SourcingRun"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    endSourcingRun: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The ended run. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SourcingRun"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    checkoutSourcingRun: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SourcingRunCheckout"];
            };
        };
        responses: {
            /** @description Checked out. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SourcingRunSummary"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getSourcingRunSummary: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                runId: components["parameters"]["RunId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The summary. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SourcingRunSummary"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    createScan: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ScanCreate"];
            };
        };
        responses: {
            /** @description The scan's read and call. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemScan"];
                };
            };
            /** @description AI is turned off for this account (`forbidden`). */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["DefaultError"];
        };
    };
    keepScan: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                scanId: components["parameters"]["ScanId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item the scan was already kept as. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Item"];
                };
            };
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Item"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    researchScan: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                scanId: components["parameters"]["ScanId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The scan with its research. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemScan"];
                };
            };
            /** @description AI is turned off for this account (`forbidden`). */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ErrorResponse"];
                };
            };
            404: components["responses"]["NotFound"];
            429: components["responses"]["RateLimited"];
            503: components["responses"]["ServiceUnavailable"];
            default: components["responses"]["DefaultError"];
        };
    };
    saveScanComparison: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                scanId: components["parameters"]["ScanId"];
                comparisonId: components["parameters"]["ComparisonId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ScanComparisonAnswer"];
            };
        };
        responses: {
            /** @description The scan with the comparison. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemScan"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listStorageLocations: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The account's bins. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StorageLocationPage"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    createStorageLocation: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StorageLocationCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StorageLocation"];
                };
            };
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getStorageLocation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                storageLocationId: components["parameters"]["StorageLocationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The bin and its items. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StorageLocationDetail"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceStorageLocation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                storageLocationId: components["parameters"]["StorageLocationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StorageLocationReplace"];
            };
        };
        responses: {
            /** @description The renamed bin. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StorageLocation"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deleteStorageLocation: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                storageLocationId: components["parameters"]["StorageLocationId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    addStorageLocationItems: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                storageLocationId: components["parameters"]["StorageLocationId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StorageLocationItemsAdd"];
            };
        };
        responses: {
            /** @description The bin with the items in it. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StorageLocationDetail"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    removeStorageLocationItem: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                storageLocationId: components["parameters"]["StorageLocationId"];
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The bin without the item. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["StorageLocationDetail"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    listClients: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The account's clients. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientList"];
                };
            };
            default: components["responses"]["DefaultError"];
        };
    };
    createClient: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClientCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Client"];
                };
            };
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getClient: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The client. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Client"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceClient: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClientReplace"];
            };
        };
        responses: {
            /** @description The changed client. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Client"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deleteClient: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    suggestClientCodeLetters: {
        parameters: {
            query: {
                /** @description The new client's name as typed so far. */
                name: string;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Letters no client of the account has. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientCodeLettersSuggestion"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getClientAgreement: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The agreement's pages. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientAgreement"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceClientAgreement: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClientAgreementReplace"];
            };
        };
        responses: {
            /** @description The agreement as it is now. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientAgreement"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deleteClientAgreement: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Removed. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    addClientAgreementPage: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClientAgreementPageAdd"];
            };
        };
        responses: {
            /** @description The stored page. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientAgreementPage"];
                };
            };
            404: components["responses"]["NotFound"];
            413: components["responses"]["PayloadTooLarge"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getClientAgreementPage: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                agreementPageId: components["parameters"]["AgreementPageId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The page with its file. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientAgreementPageContent"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    listClientPickups: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The client's pickups, newest first. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientPickupList"];
                };
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    createClientPickup: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClientPickupCreate"];
            };
        };
        responses: {
            /** @description Created. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientPickup"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    replaceClientPickup: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                pickupId: components["parameters"]["PickupId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClientPickupReplace"];
            };
        };
        responses: {
            /** @description The corrected pickup. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientPickup"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deleteClientPickup: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                pickupId: components["parameters"]["PickupId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    setClientNextCode: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClientNextCodeSet"];
            };
        };
        responses: {
            /** @description The client with its next code. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Client"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    setItemsOwner: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ItemsOwnerSet"];
            };
        };
        responses: {
            /** @description The items as they are now. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemsOwnerResult"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    setItemClientCode: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ItemClientCodeSet"];
            };
        };
        responses: {
            /** @description The item with its code. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Item"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getPickupClock: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
                /** @description Only this client's pickups and items. */
                clientId?: components["parameters"]["PickupClockClientId"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The clock as of the seller's today. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PickupClock"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getPickupClockPickup: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path: {
                pickupId: components["parameters"]["PickupId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The pickup and its items. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PickupClockPickupDetail"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    returnItem: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ItemReturn"];
            };
        };
        responses: {
            /** @description The item is given back; each live listing's outcome. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ItemReturnResult"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    undoItemReturn: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                itemId: components["parameters"]["ItemId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The item is not marked as given back. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    listConsignmentTerms: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The deal's versions. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConsignmentTermsList"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    createConsignmentTerms: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConsignmentTermsCreate"];
            };
        };
        responses: {
            /** @description Recorded. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ConsignmentTerms"];
                };
            };
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deleteConsignmentTerms: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                termsId: components["parameters"]["ConsignmentTermsId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Deleted. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
    getSaleSplit: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The sale's split. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SaleSplit"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    setSaleSitePayout: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SitePayoutWrite"];
            };
        };
        responses: {
            /** @description The sale's split with the payout applied. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SaleSplit"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    clearSaleSitePayout: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                saleId: components["parameters"]["SaleId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Cleared, or none was typed. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    listClientStatements: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The client's statements. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientStatementList"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getClientStatement: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                /** @description The statement's calendar month, `YYYY-MM`. */
                month: components["parameters"]["StatementMonthPath"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The statement. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientStatement"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    payClientStatement: {
        parameters: {
            query?: never;
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                clientId: components["parameters"]["ClientId"];
                /** @description The statement's calendar month, `YYYY-MM`. */
                month: components["parameters"]["StatementMonthPath"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StatementPayment"];
            };
        };
        responses: {
            /** @description Marked paid. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientStatement"];
                };
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    undoClientStatementPayout: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                /** @description The statement's calendar month, `YYYY-MM`. */
                month: components["parameters"]["StatementMonthPath"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Undone. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            409: components["responses"]["Conflict"];
            default: components["responses"]["DefaultError"];
        };
    };
    correctClientStatementPayout: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                /** @description The statement's calendar month, `YYYY-MM`. */
                month: components["parameters"]["StatementMonthPath"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["StatementPayoutCorrection"];
            };
        };
        responses: {
            /** @description The statement, with its payout as corrected. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientStatement"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getPayday: {
        parameters: {
            query: {
                /** @description The calendar month, `YYYY-MM`. */
                month: components["parameters"]["StatementMonthQuery"];
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The month's payday. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Payday"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getTakeHome: {
        parameters: {
            query: {
                /** @description The calendar month, `YYYY-MM`. */
                month: components["parameters"]["StatementMonthQuery"];
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The month's take-home. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TakeHome"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getSuppliesLog: {
        parameters: {
            query: {
                /** @description The calendar month, `YYYY-MM`. */
                month: components["parameters"]["StatementMonthQuery"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The month's supplies. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SuppliesLog"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getSmallBackup: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The small backup's files. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Backup"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getFullBackup: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The full backup's files and photos. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Backup"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    listClientUpdates: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The clients' updates. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientUpdateList"];
                };
            };
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    getClientUpdate: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description The update. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientUpdate"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    setClientUpdateChannel: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClientUpdateChannelSet"];
            };
        };
        responses: {
            /** @description Chosen; the update as it is now. */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientUpdate"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    recordClientUpdateSent: {
        parameters: {
            query: {
                /** @description The seller's IANA time zone, for example `America/New_York`; days and months are counted in it. */
                timeZone: components["parameters"]["SellerTimeZone"];
            };
            header: {
                /**
                 * @description A unique client-generated key (use a UUID v4) per logical action, reused unchanged on
                 *     every retry of that action. The server stores the first successful response for at
                 *     least 24 hours: a retry with the same key and body gets that response again without
                 *     repeating the action; the same key with a different body gets
                 *     `422 idempotency_key_reused`; a retry while the first request is still running gets
                 *     `409 idempotency_key_in_progress`. A request that failed changed nothing and is not
                 *     stored, so retrying it with the same key runs it again.
                 */
                "Idempotency-Key": components["parameters"]["IdempotencyKey"];
            };
            path: {
                clientId: components["parameters"]["ClientId"];
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ClientUpdateSentCreate"];
            };
        };
        responses: {
            /** @description Recorded; the update as it is now. */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ClientUpdate"];
                };
            };
            404: components["responses"]["NotFound"];
            422: components["responses"]["ValidationFailed"];
            default: components["responses"]["DefaultError"];
        };
    };
    deleteClientUpdateSent: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                clientId: components["parameters"]["ClientId"];
                sentId: components["parameters"]["ClientUpdateSentId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Taken off. */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            404: components["responses"]["NotFound"];
            default: components["responses"]["DefaultError"];
        };
    };
}
type FlattenedDeepRequired<T> = {
    [K in keyof T]-?: FlattenedDeepRequired<T[K] extends unknown[] | undefined | null ? Extract<T[K], unknown[]>[number] : T[K]>;
};
type ReadonlyArray<T> = [
    Exclude<T, undefined>
] extends [
    unknown[]
] ? Readonly<Exclude<T, undefined>> : Readonly<Exclude<T, undefined>[]>;
export const currencyCodeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["CurrencyCode"]> = ["USD"];
export const knownMarketplaceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownMarketplace"]> = ["ebay", "depop", "poshmark", "mercari", "vinted"];
export const knownIntegrationModeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownIntegrationMode"]> = ["api", "automation", "assisted"];
export const knownStatusToneValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownStatusTone"]> = ["success", "in_progress", "checking", "failed", "action_needed", "neutral"];
export const verificationMethodValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["VerificationMethod"]> = ["marketplace_api", "user_confirmation"];
export const knownProvenanceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownProvenance"]> = ["ai", "ocr", "barcode", "user", "marketplace"];
export const knownErrorCodeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownErrorCode"]> = ["invalid_request", "unauthenticated", "quota_exceeded", "forbidden", "not_found", "version_conflict", "invalid_state_transition", "already_exists", "idempotency_key_in_progress", "upload_incomplete", "upload_expired", "marketplace_not_connected", "marketplace_reauth_required", "marketplace_action_unavailable", "app_update_required", "pack_refused", "connection_read_only", "payload_too_large", "validation_failed", "idempotency_key_reused", "rate_limited", "ai_budget_exceeded", "internal_error", "service_unavailable", "marketplace_authorization_denied", "marketplace_authorization_failed"];
export const healthCheckStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["HealthCheckStatus"]> = ["ok", "unavailable"];
export const knownItemStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownItemStatus"]> = ["draft", "ready", "listed", "sold_pending_delist", "sold", "shipped", "archived"];
export const userSettableItemStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["UserSettableItemStatus"]> = ["draft", "ready", "archived"];
export const itemSortValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["ItemSort"]> = ["added_newest", "listed_newest", "listed_oldest", "price_high", "price_low", "stale_first", "profit_high", "name_az", "client", "client_code"];
export const itemConditionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["ItemCondition"]> = ["new_with_tags", "new_without_tags", "new_with_defects", "pre_owned_excellent", "pre_owned_good", "pre_owned_fair"];
export const measurementUnitValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["MeasurementUnit"]> = ["in", "cm"];
export const knownItemOwnershipValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownItemOwnership"]> = ["unsorted", "own", "client"];
export const settableItemOwnershipValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["SettableItemOwnership"]> = ["own", "client"];
export const photoRoleValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["PhotoRole"]> = ["front", "back", "tag", "flaw", "detail"];
export const photoStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["PhotoStatus"]> = ["processing", "ready", "failed"];
export const imageContentTypeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["ImageContentType"]> = ["image/jpeg"];
export const uploadFileStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["UploadFileStatus"]> = ["pending", "uploaded", "attached"];
export const uploadTargetMethodValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["UploadTarget"]["method"]> = ["PUT"];
export const analysisTierValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["AnalysisTier"]> = ["fast", "premium"];
export const analysisStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["AnalysisStatus"]> = ["queued", "running", "completed", "failed"];
export const knownAnalysisProvenanceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownAnalysisProvenance"]> = ["ai", "ocr", "barcode"];
export const knownItemBatchItemStateValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownItemBatchItemState"]> = ["uploading", "preparing_photos", "analyzing", "ready_for_review", "saved", "failed"];
export const knownSoldDataSourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSoldDataSource"]> = ["depop_inspiration", "ebay_mi", "own_history"];
export const priceTierNameValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["PriceTierName"]> = ["quick_sale", "recommended", "higher_profit"];
export const knownPriceBasisValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPriceBasis"]> = ["sold_data", "ai_estimate", "cost_floor"];
export const knownFeeEstimateSourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownFeeEstimateSource"]> = ["fee_table", "actual_fees"];
export const knownUsageMetricValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownUsageMetric"]> = ["ai_items", "premium_identifications"];
export const knownVoiceCorrectionFieldValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownVoiceCorrectionField"]> = ["title", "brand", "productName", "category", "department", "sizeLabel", "sizeSystem", "colors", "pattern", "materials", "keywords", "styleNumber", "condition", "conditionNotes", "flaws", "cost", "purchaseSource", "listPrice"];
export const knownPrefillFieldKeyValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPrefillFieldKey"]> = ["kids_gender", "category", "size", "condition", "brand", "colors", "material"];
export const knownPrefillSourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPrefillSource"]> = ["listora", "default", "ai", "you"];
export const prefillAnswerFieldValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["PrefillAnswerField"]> = ["kids_gender", "category", "size"];
export const knownListingStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownListingStatus"]> = ["draft", "queued", "publishing", "active", "ending", "ended", "sold", "error", "unknown", "needs_user_action"];
export const knownListingActionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownListingAction"]> = ["publish", "revise", "change_price", "end", "relist", "verify"];
export const listingEndReasonValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["ListingEndReason"]> = ["sold_elsewhere", "not_available", "other"];
export const knownFailedPostFieldKeyValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownFailedPostFieldKey"]> = ["photos", "title", "description", "category", "size", "brand", "condition", "colors", "material", "detail", "original_price", "price"];
export const knownFailedPostFieldStateValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownFailedPostFieldState"]> = ["kept", "refused", "unknown", "changed"];
export const knownFailedPostEditorValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownFailedPostEditor"]> = ["item", "listing", "photos"];
export const knownFailedPostTryAgainValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownFailedPostTryAgain"]> = ["retry", "publish", "relist"];
export const knownOperationKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownOperationKind"]> = ["create", "revise", "price", "end", "relist", "mark_sold", "verify", "refresh"];
export const knownOperationStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownOperationStatus"]> = ["queued", "running", "retrying", "verifying", "succeeded", "failed", "needs_user_action", "canceled"];
export const knownOperationOriginTypeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownOperationOriginType"]> = ["user", "auto_delist", "reprice_rule", "auto_refresh"];
export const knownConnectionStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownConnectionStatus"]> = ["not_connected", "connected", "degraded", "reauth_required", "revoked"];
export const knownCapabilityModeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownCapabilityMode"]> = ["api", "automation", "assisted", "bulk_file", "none"];
export const knownMarkSoldModeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownMarkSoldMode"]> = ["api", "automation", "assisted", "bulk_file", "none", "not_needed"];
export const knownConnectMethodValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownConnectMethod"]> = ["oauth", "session", "none"];
export const knownVerifyReadModeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownVerifyReadMode"]> = ["api", "automation", "user_confirm"];
export const knownImportListingsModeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownImportListingsMode"]> = ["api", "share_sheet", "bulk_file", "none"];
export const knownImageTransportModeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownImageTransportMode"]> = ["url_fetch", "upload", "user_saves_photos"];
export const knownConnectionActionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownConnectionAction"]> = ["connect", "reconnect", "check"];
export const connectionAuthorizationStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["ConnectionAuthorizationStatus"]> = ["pending", "completed", "failed", "expired"];
export const knownConnectionAttentionReasonValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownConnectionAttentionReason"]> = ["reconnect", "access_removed", "connection_problem", "expiring", "not_confirmed"];
export const knownSaleForwardingStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSaleForwardingStatus"]> = ["needs_domain", "not_set_up", "confirming", "working"];
export const knownMarketplaceSessionStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownMarketplaceSessionStatus"]> = ["not_linked", "checking", "linked", "needs_relink", "check_failed", "api_connected"];
export const sessionCookieSameSiteValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["SessionCookie"]["sameSite"]> = ["strict", "lax", "none"];
export const knownExecutionLocationValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownExecutionLocation"]> = ["cloud", "phone"];
export const devicePlatformValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["DevicePlatform"]> = ["ios"];
export const pushEnvironmentValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["PushEnvironment"]> = ["sandbox", "production"];
export const knownPhoneWorkPurposeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPhoneWorkPurpose"]> = ["operation", "session_check", "sale_check", "sale_history", "listing_import", "label_read", "offer_check", "offer_response", "listing_check", "listing_photos"];
export const knownSaleStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSaleStatus"]> = ["detected", "confirmed", "shipped", "canceled", "returned"];
export const saleSortValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["SaleSort"]> = ["sold_newest", "sold_oldest", "price_high", "price_low", "profit_high"];
export const knownSaleDetectionSourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSaleDetectionSource"]> = ["webhook", "poll", "email", "manual", "history"];
export const delistRunStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["DelistRunStatus"]> = ["in_progress", "completed", "needs_attention"];
export const knownDelistResultStateValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownDelistResultState"]> = ["pending", "verifying", "delisted", "user_confirmed", "needs_user_action", "failed", "canceled"];
export const knownSaleActionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSaleAction"]> = ["confirm", "mark_shipped", "cancel", "record_return"];
export const knownRelistDecisionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownRelistDecision"]> = ["pending", "relisted", "declined"];
export const knownFulfillmentStageValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownFulfillmentStage"]> = ["to_pack", "to_ship", "completed"];
export const knownFeeTypeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownFeeType"]> = ["marketplace", "payment", "shipping_label", "promotion", "tax", "other"];
export const feeSourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["FeeSource"]> = ["actual", "estimated"];
export const knownSaleFigureValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSaleFigure"]> = ["sale_price", "sold_at", "marketplace", "shipping_charged", "fees", "shipping_cost"];
export const knownProfitGranularityValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownProfitGranularity"]> = ["day", "week", "month"];
export const knownUserTaskKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownUserTaskKind"]> = ["list_manually", "delist_manually", "edit_manually", "confirm_sale", "reconnect", "review_match", "resolve_double_sale", "answer_offer"];
export const userTaskStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["UserTaskStatus"]> = ["open", "completed", "dismissed"];
export const userTaskUrgencyValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["UserTaskUrgency"]> = ["normal", "urgent"];
export const knownUserTaskSaleEmailReasonValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownUserTaskSaleEmailReason"]> = ["ask_before_delist", "ambiguous_match", "unknown_format"];
export const knownInviteStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownInviteStatus"]> = ["open", "expired", "redeemed", "active", "revoked"];
export const knownInviteActionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownInviteAction"]> = ["revoke", "restore"];
export const knownInviteRedemptionStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownInviteRedemptionStatus"]> = ["ready", "email_verification_sent"];
export const knownSaleEmailStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSaleEmailStatus"]> = ["unavailable", "not_set_up", "confirming", "working"];
export const knownTodayCardKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownTodayCardKind"]> = ["delist", "ship", "sold_unrecorded", "reconnect", "sales_unchecked", "review_drafts", "give_back", "finish_listing", "pickup_heads_up"];
export const knownTodayUrgencyValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownTodayUrgency"]> = ["urgent", "high", "normal"];
export const knownTodayDestinationValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownTodayDestination"]> = ["item", "sale", "marketplaces", "drafts", "pickups"];
export const knownTodayIssueActionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownTodayIssueAction"]> = ["retry", "open_task", "open_item"];
export const knownRefreshCadenceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownRefreshCadence"]> = ["off", "every_72_hours", "daily", "every_few_days", "weekly", "custom"];
export const knownListingRefreshStateValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownListingRefreshState"]> = ["scheduled", "off", "unavailable"];
export const knownPriceDropRuleScopeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPriceDropRuleScope"]> = ["item", "brand"];
export const knownPlannedPriceDropStateValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPlannedPriceDropState"]> = ["scheduled", "at_floor", "last_failed", "unavailable"];
export const knownStickerFormatValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownStickerFormat"]> = ["roll225x125", "roll2125x1", "sheet30"];
export const knownLabelCarrierValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownLabelCarrier"]> = ["usps", "ups", "fedex", "dhl", "speedx", "other"];
export const knownLabelFormatValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownLabelFormat"]> = ["label", "qr_code"];
export const knownLabelSourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownLabelSource"]> = ["marketplace", "scan"];
export const knownPackMatchValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPackMatch"]> = ["sticker", "label", "photo", "pull", "hand"];
export const knownPackScanVerdictValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPackScanVerdict"]> = ["match", "found", "wrong_order", "already_packed", "sticker_mismatch", "unknown_label", "sticker_scanned", "not_a_label"];
export const knownPullScanVerdictValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPullScanVerdict"]> = ["pulled", "to_pull", "already_pulled", "put_back", "packed", "not_sold", "shipped", "canceled", "not_waiting", "bin_sticker", "unknown_code", "off"];
export const knownActivitySourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownActivitySource"]> = ["listora", "cloud_browser", "iphone", "you", "marketplace"];
export const knownActivityOutcomeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownActivityOutcome"]> = ["succeeded", "failed", "in_progress", "waiting", "info"];
export const knownActivityKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownActivityKind"]> = ["item", "operation", "browser_session", "sale_check", "order", "sale", "delist", "task", "package"];
export const knownSaleCheckRunKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSaleCheckRunKind"]> = ["scheduled", "history"];
export const knownActivityHostValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownActivityHost"]> = ["runner", "phone"];
export const knownSaleDelistStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSaleDelistStatus"]> = ["queued", "running", "retrying", "verifying", "succeeded", "failed", "needs_user_action", "canceled", "open", "done", "dismissed"];
export const knownSaleCheckHealthValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSaleCheckHealth"]> = ["healthy", "failing", "overdue"];
export const knownListingImportStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownListingImportStatus"]> = ["reading", "importing", "finished"];
export const knownImportMatchReasonValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownImportMatchReason"]> = ["sku", "photo_and_title", "photo", "title"];
export const importAnswerKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["ImportAnswerKind"]> = ["same_item", "new_item", "skip"];
export const knownOfferActionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownOfferAction"]> = ["accept", "decline", "counter"];
export const knownOfferResponseStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownOfferResponseStatus"]> = ["queued", "running", "verifying", "succeeded", "failed"];
export const knownSyncStateValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSyncState"]> = ["syncing", "synced", "failed", "not_synced"];
export const knownMarketplaceFeatureValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownMarketplaceFeature"]> = ["sales_history", "sale_checks", "offers", "offer_answers", "listing_import", "listing_refresh", "revise", "market_comps", "price_drops"];
export const knownAppFeatureValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownAppFeature"]> = ["thrift_scan"];
export const knownSourcingModeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownSourcingMode"]> = ["bins", "store"];
export const knownScanImageRoleValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanImageRole"]> = ["item", "tag"];
export const knownScanComparisonStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanComparisonStatus"]> = ["checking", "read", "not_enough", "paused", "limit", "failed"];
export const knownScanDemandKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanDemandKind"]> = ["strong", "steady", "crowded", "unknown"];
export const knownScanComparisonOutcomeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanComparisonOutcome"]> = ["read", "check", "rate_limited", "failed"];
export const scanComparisonStatsLevelValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["ScanComparisonStats"]["level"]> = ["model_and_size", "model", "type_and_size", "type"];
export const knownScanCallKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanCallKind"]> = ["buy", "your_call", "skip", "checking"];
export const knownScanPricingStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanPricingStatus"]> = ["checking", "ready"];
export const knownScanPricingSourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanPricingSource"]> = ["web", "ebay", "depop", "poshmark", "mercari", "vinted"];
export const knownScanRealityKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanRealityKind"]> = ["own_sales", "market_sold", "asking", "retail", "web", "brand_pulse", "cost", "missing"];
export const knownScanConfidenceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanConfidence"]> = ["high", "medium", "low"];
export const knownScanBasisValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanBasis"]> = ["own_history", "market_sold", "web_info", "ai_estimate", "none"];
export const knownScanDecisionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanDecision"]> = ["undecided", "kept", "skipped", "replaced"];
export const knownScanSignalKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanSignalKind"]> = ["retail", "new_with_tags", "web_resale", "brand_pulse", "trend", "style", "asking", "demand", "unsold", "calibrated", "prices", "missing", "cost"];
export const knownScanRetailSourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanRetailSource"]> = ["tag", "web"];
export const knownScanTrendSourceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanTrendSource"]> = ["own_history"];
export const knownScanTrendDirectionValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanTrendDirection"]> = ["up", "down", "steady", "unknown"];
export const knownScanResearchStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanResearchStatus"]> = ["found", "not_found", "no_brand"];
export const knownScanResearchReputationValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownScanResearchReputation"]> = ["strong", "average", "weak", "unknown"];
export const knownClientColorValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownClientColor"]> = ["coral", "tangerine", "sunflower", "lime", "emerald", "teal", "sky", "cobalt", "violet", "magenta"];
export const knownClientUpdateCadenceValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownClientUpdateCadence"]> = ["weekly", "before_payday"];
export const knownClientAgreementContentTypeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownClientAgreementContentType"]> = ["image/jpeg", "application/pdf"];
export const knownPickupStageValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPickupStage"]> = ["listing", "selling", "heads_up", "give_back"];
export const knownPickupItemStateValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPickupItemState"]> = ["to_list", "listed", "archived", "sold", "returned"];
export const knownPickupItemStageValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownPickupItemStage"]> = ["on_time", "heads_up", "give_back", "done"];
export const knownItemReturnOutcomeValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownItemReturnOutcome"]> = ["ending", "left_up"];
export const knownConsignmentReturnPolicyValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownConsignmentReturnPolicy"]> = ["deduct_from_next", "seller_covers"];
export const knownConsignmentLineKindValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownConsignmentLineKind"]> = ["sale", "return"];
export const knownConsignmentLineBasisValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownConsignmentLineBasis"]> = ["marketplace", "entered", "estimated"];
export const knownStatementStatusValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownStatementStatus"]> = ["open", "paid", "settled"];
export const knownStatementPayBlockerValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownStatementPayBlocker"]> = ["no_lines", "estimated_lines", "nothing_owed"];
export const knownClientUpdateChannelValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownClientUpdateChannel"]> = ["text", "email"];
export const knownClientUpdateSentViaValues: ReadonlyArray<FlattenedDeepRequired<components>["schemas"]["KnownClientUpdateSentVia"]> = ["text", "email", "other"];
