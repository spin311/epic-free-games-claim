// Small inline icons in the text colour, instead of emoji or text glyphs whose
// look differs per OS and font.
const PATHS = {
    warning: "M8 2.5 14.5 13.5h-13ZM8 6.5v3.2M8 11.6v.1",
    heart: "M8 13.5S2.5 10.2 2.5 6.3A2.9 2.9 0 0 1 8 5a2.9 2.9 0 0 1 5.5 1.3c0 3.9-5.5 7.2-5.5 7.2Z",
    close: "M4 4l8 8M12 4l-8 8",
    info: "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8ZM8 7.3v3.9M8 4.9v.1",
    chevron: "M6 3.5 10.5 8 6 12.5",
    show: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z",
    hide: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8ZM8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM2.5 13.5l11-11",
} as const;

interface IconProps {
    name: keyof typeof PATHS;
    className?: string;
}

function Icon({name, className}: IconProps) {
    return (
        <svg className={className} width={12} height={12} viewBox="0 0 16 16" fill="none"
             stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round"
             aria-hidden="true" focusable="false">
            <path d={PATHS[name]}/>
        </svg>
    );
}

export default Icon;
