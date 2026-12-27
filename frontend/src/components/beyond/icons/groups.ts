export type IconGroup = { title: string; names: string[] };

/** What every pack draws, under the same names, so one pack can stand in for another. */
export const ICON_GROUPS: IconGroup[] = [
    { title: "Basics", names: ["home", "search", "settings", "menu", "more", "plus", "minus", "close", "check", "eye", "eye-off", "filter"] },
    { title: "Arrows", names: ["arrow-left", "arrow-right", "arrow-up", "arrow-down", "chevron-left", "chevron-right", "chevron-up", "chevron-down", "external-link", "refresh", "undo", "redo"] },
    { title: "Files", names: ["folder", "file", "image", "camera", "video", "play", "pause", "download", "upload", "cloud", "code", "chart"] },
    { title: "People", names: ["user", "users", "mail", "chat", "phone", "send", "bell", "heart", "star", "share", "link", "globe"] },
    { title: "Things", names: ["trash", "edit", "copy", "lock", "calendar", "clock", "bookmark", "map-pin", "cart", "card", "info", "warning"] },
];

/** What only Plain draws on top, but for the eight in SIGNS. A title from above adds to that group. */
export const MORE_ICONS: IconGroup[] = [
    { title: "Basics", names: ["spinner", "help", "alert-circle", "check-circle", "close-circle", "block", "verified", "quiz", "shield-settings", "home-add", "zoom-in", "zoom-out", "shield-check", "fingerprint"] },
    { title: "Arrows", names: ["arrow-outward", "arrow-range", "chevrons-down", "swap-horizontal", "swap-vertical", "login", "logout", "refresh-auto", "restart", "history"] },
    { title: "Files", names: ["cloud-off", "cloud-upload", "copy-all", "paste", "folder-add", "folder-move", "folder-remove", "folder-off", "folder-open", "database", "trash-sweep", "note-edit", "file-upload", "archive", "inbox", "save", "printer", "paperclip", "scissors"] },
    { title: "People", names: ["swipe", "tap", "hand", "thumb-up", "thumb-down", "translate", "accessibility", "user-switch", "shield-user", "smile", "party", "user-add", "user-remove", "link-off", "at-sign", "bell-off", "megaphone", "sad", "neutral", "laugh"] },
    { title: "Things", names: ["dice", "puzzle", "compass", "crosshair", "hourglass", "key", "tag", "lightbulb", "flask", "book-open", "newspaper", "pin", "heart-pulse", "lock-open", "calendar-add", "calendar-check", "stopwatch", "flag", "briefcase", "building", "wrench", "umbrella", "magic-wand"] },
    { title: "Sound", names: ["album", "microphone-user", "sound-wave", "headphones", "library-music", "lyrics", "mic", "music-note", "playlist", "playlist-add", "playlist-add-check", "playlist-play", "playlist-remove", "play-next", "radio", "repeat", "repeat-one", "shuffle", "speaker", "volume", "volume-low", "volume-off", "skip-next", "skip-previous", "fast-forward", "fast-rewind", "forward-10", "replay-10", "stop"] },
    { title: "Pictures", names: ["image-text", "image-add", "images", "panorama", "landscape", "wallpaper", "movie", "closed-caption", "subtitles", "pause-circle", "play-circle", "slow-motion", "blur-on", "blur-off", "contrast", "tonality", "gradient", "colorize", "paint-bucket", "palette", "highlighter", "filter-tilt-shift", "flare", "focus", "frame", "rounded-corner", "flip-to-back", "flip-to-front", "layers", "cube", "screen-rotation", "crop"] },
    { title: "Layout", names: ["apps", "grid", "list", "rows", "columns", "carousel", "layout-side", "bottom-panel-open", "top-panel-open", "align-left", "align-center", "align-top", "align-bottom", "list-numbered", "text", "text-size", "heading", "sort", "filter-lines", "reorder", "grip", "more-vertical", "square", "circle", "checkbox", "radio-button", "toggle", "smart-button", "steps", "sliders", "fit-screen", "fullscreen", "fullscreen-exit", "expand", "shrink"] },
    { title: "Devices", names: ["server", "install", "system-update", "devices", "laptop", "smartphone", "keyboard", "chip", "terminal", "hub", "signal", "gamepad", "gamepad-retro", "wifi", "battery", "bluetooth", "plug", "monitor", "tablet", "mouse", "qr-code", "robot", "git-branch", "git-commit", "pull-request"] },
    { title: "Charts", names: ["bar-chart", "bar-chart-stacked", "bubble-chart", "line-chart", "timeline", "trending-up", "gauge", "pie-chart", "trending-down", "kanban"] },
    { title: "Nature", names: ["sparkles", "moon", "moon-off", "sun", "bolt", "bug", "flame", "flower", "rainbow", "drop", "waves", "paw", "planet", "snow", "wind", "storm", "leaf", "tree"] },
    { title: "Text", names: ["text-bold", "text-italic", "text-underline", "text-strikethrough", "quote", "hash", "table", "eraser"] },
    { title: "Shop", names: ["bag", "wallet", "coin", "receipt", "percent", "gift", "parcel", "store"] },
    { title: "Travel", names: ["car", "bus", "train", "truck", "plane", "bike", "route", "bed"] },
    { title: "Food", names: ["coffee", "pizza", "utensils", "wine", "cake"] },
    { title: "Health and school", names: ["pill", "syringe", "stethoscope", "bandage", "thermometer", "brain", "microscope", "graduation-cap", "ruler", "calculator"] },
    { title: "Game", names: ["bow", "axe", "helmet", "castle", "chest", "potion", "crown", "medal"] },
];

/** Stats, effects and signs of a game. Every pack draws them, and SIGNS. */
export const GAME_ICONS: IconGroup[] = [
    { title: "Game", names: ["sword", "shield", "hammer", "bricks", "skull", "trophy", "virus", "radiation", "curse", "contagious", "vengeance", "target", "gem", "sacrifice"] },
];

/** The names of MORE_ICONS every pack draws too. */
export const SIGNS = ["bolt", "drop", "flame", "crosshair", "block", "logout", "skip-previous", "skip-next"];
