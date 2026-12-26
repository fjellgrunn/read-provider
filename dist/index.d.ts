export declare const profile = "fjell-adaptive-v1/read-1";
export declare const viewName = "failed-tests/1";
type Id = number | string;
export interface Scope {
    audience: string;
    policy: string;
    schema: string;
    key: {
        kt: "build";
        pk: Id;
        loc?: {
            kt: string;
            lk: Id;
        }[];
    };
    filters: Record<string, never>;
    order: ["shard", "id"];
}
export type RequiredCut = Record<string, number>;
export type Detail = "ids" | "count";
export type Snapshot = {
    shard: string;
    rev: number;
    failed: number;
    total: number;
    ids?: number[];
};
export type Gap = "missing" | "outdated" | "disputed" | "unavailable-history" | "insufficient-detail";
export interface Answer {
    observedCount: number;
    confirmedCount: number | null;
    confirmedTotal: number | null;
    ids?: [string, number][];
    gaps: [string, Gap][];
}
export interface Binding {
    profile: typeof profile;
    view: typeof viewName;
    scope: Scope;
    required: RequiredCut;
    detail: Detail;
}
export interface Page {
    binding: Binding;
    answer: Answer;
    next?: string;
}
export interface Options {
    scope: Scope;
    owners: string[];
    /** Trusted callback must check the current principal and live grant on every invocation. */
    authorize: () => boolean;
    pageSize?: number;
    optimize?: boolean;
}
/** Construct once per live grant. Only the host receives ingestion and control methods. */
export declare function createProvider(options: Options): {
    accept: (issuer: string, batch: readonly Snapshot[]) => void;
    read: (view: string, requested: Scope, required: RequiredCut, detail: Detail, cursor?: string) => Page;
    disableOptimization(): void;
    close(): void;
};
export {};
