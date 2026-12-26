import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import FrequencySelect from "@/entrypoints/components/FrequencySelect.tsx";
import { ClaimFrequency } from "@/entrypoints/enums/claimFrequency.ts";

const UNLOCK_NOTE = "Also checks as soon as Epic";

function render(value: ClaimFrequency, isEpicOn: boolean): string {
    return renderToStaticMarkup(createElement(FrequencySelect, {
        value, onChange: () => {}, claimHour: null, onClaimHourChange: () => {}, isEpicOn,
    }));
}

describe("the how-often dropdown's note about Epic's new games", () => {
    it.each([ClaimFrequency.DAILY, ClaimFrequency.HOURLY, ClaimFrequency.EVERY_12_HOURS])("shows for %s", (frequency) => {
        expect(render(frequency, true)).toContain(UNLOCK_NOTE);
    });

    it("is left out on browser start, which has no such check", () => {
        expect(render(ClaimFrequency.BROWSER_START, true)).not.toContain(UNLOCK_NOTE);
    });

    it("is left out while Epic is off", () => {
        expect(render(ClaimFrequency.DAILY, false)).not.toContain(UNLOCK_NOTE);
    });
});
