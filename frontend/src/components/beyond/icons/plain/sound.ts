import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, PLAIN, soft, softBox } from "./style";

// Transport shapes are 14 tall, the speaker stays put across volumes, playlist signs sit at the lower right.

/** A closed shape: an outline, and solid when filled. */
/* @__NO_SIDE_EFFECTS__ */ const solid = (d: string): Part[] => [{ line: d }, { fill: d, on: "filled" }];

const SLEEVE = softBox(3, 4, 13, 20, 3);

const SLIDE = { x: [0, 1.5, 0], at: [0, 0.45, 1], duration: 650 };

const DISC = circle(13, 12, 8);

const GROOVE = "M16.45 9.11A4.5 4.5 0 0 1 16.45 14.89";

const SLEEVE_NOTE: Part[] = [{ fill: circle(7, 14.75, 2) }, { line: "M8 14.75V8.5L10.25 10", weight: 0.9 }];

export const album: IconDrawing = {
    name: "album",
    style: PLAIN,
    words: ["album", "record", "vinyl", "disc", "sleeve", "collection"],
    parts: [
        { on: "line", cut: [{ fill: SLEEVE }, { line: SLEEVE }], parts: [{ move: SLIDE, parts: [{ line: DISC }, { line: GROOVE }] }] },
        // Solid, a gap of 1.5 parts the disc from the sleeve.
        { on: "filled", cut: [{ fill: "M0 0H15.5V24H0z" }], parts: [{ move: SLIDE, cut: [{ line: GROOVE, weight: 0.75 }], parts: [{ fill: DISC }, { line: DISC }] }] },
        { line: SLEEVE },
        { on: "line", parts: SLEEVE_NOTE },
        { on: "filled", away: { scale: 0.6, origin: [8, 12] }, cut: SLEEVE_NOTE, parts: [{ fill: SLEEVE }] },
    ],
};

const SINGER = circle(7.5, 7, 3.5);

const TORSO = soft([[3, 15, 3.5], [12, 15, 3.5], [12, 21, 2], [3, 21, 2]]);

// A hand microphone, leaning to the singer: ball, a slit and a tapered grip.
const BALL = circle(17, 9, 3.25);

const SLIT = { line: "M15.29 13.08L20.93 11.04", weight: 0.75 };

const GRIP = soft([[17.14, 13.2, 0.4], [19.58, 12.32, 0.4], [21.26, 19.16, 0.5], [20.22, 19.54, 0.5]]);

export const microphoneUser: IconDrawing = {
    name: "microphone-user",
    style: PLAIN,
    words: ["artist", "singer", "performer", "microphone", "user", "voice"],
    parts: [
        ...solid(SINGER),
        ...solid(TORSO),
        {
            move: { y: [0, -1.5, 0.25, 0], at: [0, 0.4, 0.75, 1], duration: 600 },
            parts: [
                { cut: [SLIT], parts: [{ line: GRIP }, { fill: GRIP }, { fill: BALL }] },
            ],
        },
    ],
};

// Each bar draws in toward its middle: the offset makes up for a stroke that shrinks from one end.
/* @__NO_SIDE_EFFECTS__ */ const level = (x: number, top: number, keep: number, delay: number): Part[] => {
    const move = { y: [0, (12 - top) * (1 - keep), 0], draw: [1, keep, 1], at: [0, 0.45, 1], duration: 500, delay };
    const line = `M${x} ${top}V${24 - top}`;
    return [{ line, move }, { line, weight: 1.25, on: "filled", move }];
};

export const soundWave: IconDrawing = {
    name: "sound-wave",
    style: PLAIN,
    words: ["graphic", "eq", "audio", "waveform", "voice", "levels"],
    parts: [...level(4, 10, 0.2, 0), ...level(8, 6, 0.5, 80), ...level(12, 3, 0.45, 160), ...level(16, 8, 0.4, 80), ...level(20, 10, 0.2, 0)],
};

export const headphones: IconDrawing = {
    name: "headphones",
    style: PLAIN,
    words: ["headset", "audio", "listen", "earphones", "sound"],
    parts: [
        {
            move: { rotate: [0, -9, 6, -2, 0], origin: [12, 4], duration: 750 },
            // The solid band sits half a unit in, so its outer edge runs on into the cups.
            parts: [{ line: "M3 16V12A9 9 0 0 1 21 12V16", on: "line" }, { line: "M3.5 16V12A8.5 8.5 0 0 1 20.5 12V16", weight: 1.5, on: "filled" }, ...solid(softBox(3, 13, 8, 21, 2.5)), ...solid(softBox(16, 13, 21, 21, 2.5))],
        },
    ],
};

const SHELF = softBox(7, 3, 21, 17, 3);

const SHELF_NOTE: Part[] = [
    {
        move: { y: [0, -1.25, 0.25, 0], at: [0, 0.4, 0.75, 1], duration: 550 },
        parts: [{ fill: circle(12.25, 12.75, 2.25) }, { line: "M13.5 12.75V7L16.5 8.5" }],
    },
];

export const libraryMusic: IconDrawing = {
    name: "library-music",
    style: PLAIN,
    words: ["library", "music", "collection", "songs", "albums"],
    parts: [
        ...bold("M3 7V17A4 4 0 0 0 7 21H17"),
        { line: SHELF },
        { on: "line", parts: SHELF_NOTE },
        { on: "filled", away: { scale: 0.6, origin: [14, 10] }, cut: SHELF_NOTE, parts: [{ fill: SHELF }] },
    ],
};

const BUBBLE = soft([[3, 4, 4], [21, 4, 4], [21, 17, 4], [9, 17, 1.5], [3, 22.5, 1.5]]);

const SONG: Part[] = [
    {
        move: { y: [0, -1, 0], rotate: [0, -8, 0], origin: [12, 11], duration: 550 },
        parts: [{ fill: circle(8.75, 13, 1.9) }, { fill: circle(14.75, 12, 1.9) }, { line: soft([[9.75, 13], [9.75, 8.5, 0.5], [15.75, 7.5, 0.5], [15.75, 12]], true), weight: 0.9 }],
    },
];

export const lyrics: IconDrawing = {
    name: "lyrics",
    style: PLAIN,
    words: ["lyrics", "words", "song", "text", "sing", "karaoke"],
    parts: [
        { line: BUBBLE },
        { on: "line", parts: SONG },
        { on: "filled", away: { scale: 0.6 }, cut: SONG, parts: [{ fill: BUBBLE }] },
    ],
};

export const mic: IconDrawing = {
    name: "mic",
    style: PLAIN,
    words: ["microphone", "record", "voice", "audio", "speak"],
    parts: [
        { move: { y: [0, 1.25, -0.75, 0], at: [0, 0.35, 0.7, 1], duration: 550 }, parts: solid(softBox(9, 3, 15, 14, 3)) },
        ...bold("M5 11A7 7 0 0 0 19 11"),
        ...bold("M12 18V21"),
        ...bold("M8 21H16"),
    ],
};

export const musicNote: IconDrawing = {
    name: "music-note",
    style: PLAIN,
    words: ["music", "note", "song", "melody", "tune", "audio"],
    parts: [
        {
            move: { rotate: [0, 10, -5, 0], origin: [9, 17], duration: 600 },
            // The solid stem is set so its right edge runs on into the head.
            parts: [
                ...solid(circle(9, 17, 4)),
                { line: "M13 17V3C13.5 8 20 7 19 13", on: "line" },
                { line: "M12.75 17V3C13.25 8 19.75 7 18.75 13", weight: 1.25, on: "filled" },
            ],
        },
    ],
};

const LINES: Part[] = [...bold("M3 5H19"), ...bold("M3 10H19"), ...bold("M3 15H9")];

/* @__NO_SIDE_EFFECTS__ */ const listed = (name: string, words: string[], sign: Part[]): IconDrawing => ({ name, style: PLAIN, words, parts: [...LINES, ...sign] });

export const playlist = listed("playlist", ["queue", "music", "playlist", "songs", "tracks"], [
    { move: { y: [0, -1.25, 0.25, 0], at: [0, 0.4, 0.75, 1], duration: 550 }, parts: [{ fill: circle(15, 19.5, 2.5) }, ...bold("M16.5 19.5V13.5C17 16 20.5 15.5 20.5 18")] },
]);

export const playlistAdd = listed("playlist-add", ["playlist", "add", "queue", "new", "save"], [
    { move: { rotate: [0, 90], origin: [17.5, 17.5], duration: 500 }, parts: [...bold("M14 17.5H21"), ...bold("M17.5 14V21")] },
]);

export const playlistAddCheck = listed("playlist-add-check", ["playlist", "add", "check", "added", "saved", "done"], bold(soft([[13.5, 17.5], [16.5, 20.5, 1], [22, 15]], true), { draw: [0, 1], duration: 450 }));

// The triangle of play, small: a straight left side and a clear point.
const SMALL_PLAY = soft([[14.5, 13.2, 0.9], [21.7, 17.6, 0.9], [14.5, 22, 0.9]]);

export const playlistPlay = listed("playlist-play", ["playlist", "play", "queue", "start", "listen"], [
    { move: { x: [0, -1, 1.25, 0], at: [0, 0.25, 0.65, 1], duration: 500 }, parts: solid(SMALL_PLAY) },
]);

export const playlistRemove = listed("playlist-remove", ["playlist", "remove", "delete", "queue", "cross"], [
    { move: { rotate: [0, 90], origin: [17.5, 17.5], duration: 500 }, parts: [...bold("M14.5 14.5L20.5 20.5"), ...bold("M20.5 14.5L14.5 20.5")] },
]);

export const playNext: IconDrawing = {
    name: "play-next",
    style: PLAIN,
    words: ["queue", "play", "next", "upcoming", "playlist"],
    parts: [
        ...bold("M3 6H10"),
        ...bold("M3 12H10"),
        ...bold("M3 19H21"),
        { move: { x: [0, -1.5, 0.25, 0], at: [0, 0.4, 0.8, 1], duration: 600 }, parts: solid(soft([[14.5, 4.6, 0.9], [21.7, 9, 0.9], [14.5, 13.4, 0.9]])) },
    ],
};

const SET = softBox(3, 8, 21, 21, 3.5);

const DIAL: Part[] = [{ line: circle(8.5, 14.5, 2.5) }, { line: "M14.5 12.5H17.5" }, { line: "M14.5 16.5H17.5" }];

export const radio: IconDrawing = {
    name: "radio",
    style: PLAIN,
    words: ["broadcast", "station", "tuner", "antenna", "receiver", "fm"],
    parts: [
        { move: { rotate: [0, -12, 8, -3, 0], origin: [6, 8], duration: 700 }, parts: bold("M6 8L17 3") },
        { line: SET },
        { on: "line", parts: DIAL },
        { on: "filled", away: { scale: 0.6, origin: [12, 14.5] }, cut: DIAL, parts: [{ fill: SET }] },
    ],
};

/* @__NO_SIDE_EFFECTS__ */ const along = (by: number, delay = 0): Move => ({ x: [0, by, 0], at: [0, 0.45, 1], duration: 550, delay });

const LOOP: Part[] = [
    { move: along(1.5), parts: bold(`M3 12V9A4 4 0 0 1 7 5H19.5${soft([[16.5, 2], [20, 5, 1], [16.5, 8]], true)}`) },
    { move: along(-1.5), parts: bold(`M21 12V15A4 4 0 0 1 17 19H4.5${soft([[7.5, 16], [4, 19, 1], [7.5, 22]], true)}`) },
];

export const repeat: IconDrawing = {
    name: "repeat",
    style: PLAIN,
    words: ["loop", "again", "cycle", "replay", "playback"],
    parts: LOOP,
};

const ONE = soft([[10.75, 11], [12.25, 10, 0.4], [12.25, 14]], true);

export const repeatOne: IconDrawing = {
    name: "repeat-one",
    style: PLAIN,
    words: ["repeat", "one", "loop", "single", "track"],
    parts: [...LOOP, { move: { y: [0, -0.5, 0], duration: 450, delay: 200 }, parts: [{ line: ONE }, { line: ONE, weight: 1.25, on: "filled" }] }],
};

/* @__NO_SIDE_EFFECTS__ */ const cross = (from: number, delay: number): Part => ({
    move: along(1.5, delay),
    parts: bold(`M3 ${from}H6C11 ${from} 12 ${24 - from} 17 ${24 - from}H20.5${soft([[17.5, 21 - from], [21, 24 - from, 1], [17.5, 27 - from]], true)}`),
});

export const shuffle: IconDrawing = {
    name: "shuffle",
    style: PLAIN,
    words: ["random", "mix", "order", "cross", "playback"],
    parts: [cross(6, 0), cross(18, 100)],
};

const CABINET = softBox(5, 3, 19, 21, 4);

const PULSE = { scale: [1, 1.18, 0.92, 1], origin: [12, 14.5] as [number, number], duration: 500 };

const CONE: Part = { line: circle(12, 14.5, 3), move: PULSE };

const TWEETER: Part = { fill: circle(12, 7.25, 1.5) };

export const speaker: IconDrawing = {
    name: "speaker",
    style: PLAIN,
    words: ["loudspeaker", "audio", "sound", "output", "box"],
    parts: [
        { line: CABINET },
        { on: "line", parts: [CONE, TWEETER] },
        { on: "filled", away: { scale: 0.6 }, cut: [CONE, TWEETER], parts: [{ fill: CABINET }] },
    ],
};

const HORN = soft([[3, 9, 1.5], [7, 9, 0.5], [12, 4.5, 1.5], [12, 19.5, 1.5], [7, 15, 0.5], [3, 15, 1.5]]);

/* @__NO_SIDE_EFFECTS__ */ const wave = (line: string, delay: number): Part => {
    const move = { x: [0, 1, 0], opacity: [1, 0.25, 1], duration: 450, delay };
    return { parts: [{ line, move }, { line, weight: 1.35, on: "filled", move }] };
};

const NEAR = "M15.5 9A4.5 4.5 0 0 1 15.5 15";

export const volume: IconDrawing = {
    name: "volume",
    style: PLAIN,
    words: ["volume", "up", "sound", "speaker", "loud"],
    parts: [...solid(HORN), wave(NEAR, 0), wave("M18.5 6A9 9 0 0 1 18.5 18", 150)],
};

export const volumeLow: IconDrawing = {
    name: "volume-low",
    style: PLAIN,
    words: ["volume", "down", "quiet", "sound", "speaker"],
    parts: [...solid(HORN), wave(NEAR, 0)],
};

export const volumeOff: IconDrawing = {
    name: "volume-off",
    style: PLAIN,
    words: ["volume", "off", "mute", "silent", "speaker"],
    parts: [...solid(HORN), { move: { x: [0, -1, 1, -0.5, 0], duration: 500 }, parts: [...bold("M16 9.5L21 14.5"), ...bold("M21 9.5L16 14.5")] }],
};

// Back is forward seen in a mirror.
/* @__NO_SIDE_EFFECTS__ */ const skip = (name: string, words: string[], side: (x: number) => number): IconDrawing => ({
    name,
    style: PLAIN,
    words,
    parts: [
        {
            move: along((side(1) - side(0)) * 1.5),
            parts: [...solid(soft([[side(5), 5, 2], [side(15.5), 12, 2], [side(5), 19, 2]])), ...bold(`M${side(19)} 5V19`)],
        },
    ],
});

export const skipNext = skip("skip-next", ["skip", "next", "track", "forward", "playback"], (x) => x);
export const skipPrevious = skip("skip-previous", ["skip", "previous", "track", "back", "playback"], (x) => 24 - x);

/* @__NO_SIDE_EFFECTS__ */ const fast = (name: string, words: string[], side: (x: number) => number): IconDrawing => ({
    name,
    style: PLAIN,
    words,
    // The leading triangle goes first.
    parts: /* @__PURE__ */ [2.5, 13.5].map((x, i) => ({
        move: along((side(1) - side(0)) * 1.25, (1 - i) * 100),
        parts: solid(soft([[side(x), 6, 1.75], [side(x + 8), 12, 1.5], [side(x), 18, 1.75]])),
    })),
});

export const fastForward = fast("fast-forward", ["fast", "forward", "seek", "ahead", "playback"], (x) => x);
export const fastRewind = fast("fast-rewind", ["fast", "rewind", "seek", "back", "playback"], (x) => 24 - x);

const TEN = ["M8.25 12.25L9.75 11.25V16.75", softBox(12.75, 11.25, 16, 16.75, 1.6)];

/* @__NO_SIDE_EFFECTS__ */ const jump = (name: string, words: string[], side: (x: number) => number): IconDrawing => {
    const way = side(1) - side(0);
    const ring = `M${side(18.5)} 8A8.5 8.5 0 1 ${way > 0 ? 1 : 0} ${side(12)} 5${soft([[side(10), 2], [side(13.5), 5, 1], [side(10), 8]], true)}`;
    return {
        name,
        style: PLAIN,
        words,
        parts: [
            { move: { rotate: [0, 40 * way, 0], at: [0, 0.45, 1], origin: [12, 13.5], duration: 650 }, parts: bold(ring) },
            ...TEN.flatMap((line): Part[] => [{ line, weight: 0.85 }, { line, weight: 1.15, on: "filled" }]),
        ],
    };
};

export const forward10 = jump("forward-10", ["forward", "skip", "ahead", "seconds", "seek"], (x) => x);
export const replay10 = jump("replay-10", ["replay", "rewind", "back", "seconds", "seek"], (x) => 24 - x);

const BLOCK = softBox(5, 5, 19, 19, 4);

export const stop: IconDrawing = {
    name: "stop",
    style: PLAIN,
    words: ["halt", "end", "square", "playback", "finish"],
    // Pressed like a key.
    parts: [{ move: { y: [0, 1.5, -0.5, 0], at: [0, 0.35, 0.7, 1], duration: 450 }, parts: solid(BLOCK) }],
};

const sound: IconDrawing[] = [
    album, microphoneUser, soundWave, headphones, libraryMusic, lyrics, mic, musicNote,
    playlist, playlistAdd, playlistAddCheck, playlistPlay, playlistRemove, playNext,
    radio, repeat, repeatOne, shuffle, speaker, volume, volumeLow, volumeOff,
    skipNext, skipPrevious, fastForward, fastRewind, forward10, replay10, stop,
];
export default sound;
