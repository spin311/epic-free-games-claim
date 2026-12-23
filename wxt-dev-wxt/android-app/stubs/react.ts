// The store modules import a module with React hooks; the check never calls one.
const unused = (): never => { throw new Error("React isn't part of the listing bundle"); };

export const useCallback = unused;
export const useEffect = unused;
export const useRef = unused;
export const useState = unused;
