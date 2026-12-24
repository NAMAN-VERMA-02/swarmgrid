/* Where everything is on sprites.webp. bake.ts renders it from the 3D models, view2d.ts stamps it. */

export const PITCH = (54 * Math.PI) / 180; // the 2D view's fixed camera angle
export const S = 112; // pixels per cell on the sheet
export const TURNS = 16;
/** Rows of robots, one column per direction. */
export const MOODS = ['calm', 'blink', 'scared', 'hunt', 'lost'] as const;
export type Mood = (typeof MOODS)[number];
export const ROBOT = { w: 112, h: 118, foot: 78 }; // foot: how far down the frame the floor point is
export const THINGS = ['pod', 'crate', 'parcel', 'hatch', 'deskEast', 'deskWest', 'deskSouth', 'deskNorth'] as const;
export type Thing = (typeof THINGS)[number];
export const THING = { w: 136, h: 150, foot: 108 };
export const SHEET = { w: ROBOT.w * TURNS, h: ROBOT.h * MOODS.length + THING.h };
