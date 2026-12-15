export type EpicKeyImage = { type?: string; url?: string };

export type EpicPromotionOffer = {
    startDate?: string;
    endDate?: string;
    discountSetting?: { discountPercentage?: number };
};

export type EpicElement = {
    title?: string;
    description?: string;
    productSlug?: string | null;
    // BASE_GAME, BUNDLE, ADD_ON, OTHERS, ...
    offerType?: string;
    categories?: { path?: string }[];

    price?: {
        totalPrice?: {
            discountPrice?: number;
            originalPrice?: number;
        };
        // The discount rules in effect, with when each ends.
        lineOffers?: { appliedRules?: { endDate?: string }[] }[];
    };

    promotions?: {
        promotionalOffers?: { promotionalOffers?: EpicPromotionOffer[] }[];
        upcomingPromotionalOffers?: { promotionalOffers?: EpicPromotionOffer[] }[];
    };

    catalogNs?: { mappings?: { pageSlug?: string }[] };
    offerMappings?: { pageSlug?: string }[];

    keyImages?: EpicKeyImage[];

    // Store search only: ISO country codes the offer isn't sold in.
    countriesBlacklist?: string[] | null;
};

export type EpicSearchResponse = {
    data?: {
        Catalog?: {
            searchStore?: {
                elements?: EpicElement[];
            };
        };
    };
};