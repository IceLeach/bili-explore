export const EXIT_CODES = {
    BAD_ARGS: 2,
    INVALID_BVID: 2,
    NEED_LOGIN: 3,
    RISK_CONTROL: 4,
    NETWORK: 4,
    HTTP_ERROR: 4,
    NO_SUBTITLE: 5,
    NO_STORYBOARD: 5,
    UNKNOWN: 1,
};
export class BiliError extends Error {
    code;
    hint;
    details;
    constructor(code, message, options = {}) {
        super(message);
        this.name = 'BiliError';
        this.code = code;
        if (options.hint)
            this.hint = options.hint;
        if (options.details)
            this.details = options.details;
    }
    get exitCode() {
        return EXIT_CODES[this.code];
    }
    toJSON() {
        return {
            code: this.code,
            message: this.message,
            ...(this.hint ? { hint: this.hint } : {}),
            ...(this.details ? { details: this.details } : {}),
        };
    }
}
export function asBiliError(err) {
    if (err instanceof BiliError)
        return err;
    if (err instanceof Error) {
        return new BiliError('UNKNOWN', err.message, { details: { name: err.name } });
    }
    return new BiliError('UNKNOWN', String(err));
}
