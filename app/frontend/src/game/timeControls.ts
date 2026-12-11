import type { TimeControl } from "./usePlayGame";

export interface TimeControlPreset extends TimeControl {
    id: string;
    category: "Bullet" | "Blitz" | "Rapid" | "Classical";
}

export const TIME_PRESETS: TimeControlPreset[] = [
    { id: "1+0", category: "Bullet", baseMinutes: 1, incrementSeconds: 0 },
    { id: "2+1", category: "Bullet", baseMinutes: 2, incrementSeconds: 1 },
    { id: "3+0", category: "Blitz", baseMinutes: 3, incrementSeconds: 0 },
    { id: "3+2", category: "Blitz", baseMinutes: 3, incrementSeconds: 2 },
    { id: "5+0", category: "Blitz", baseMinutes: 5, incrementSeconds: 0 },
    { id: "10+0", category: "Rapid", baseMinutes: 10, incrementSeconds: 0 },
    { id: "10+5", category: "Rapid", baseMinutes: 10, incrementSeconds: 5 },
    { id: "15+10", category: "Rapid", baseMinutes: 15, incrementSeconds: 10 },
    { id: "30+0", category: "Classical", baseMinutes: 30, incrementSeconds: 0 },
];

export function presetLabel(p: TimeControl): string {
    return `${p.baseMinutes} | ${p.incrementSeconds}`;
}
