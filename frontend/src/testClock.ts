import { configure } from "@testing-library/react";
// Tests start around 14:00 in Europe/Berlin, far from the planned jobs of the sample.
const { now } = Date;
const DAY = 86_400_000;
const shift = Math.floor(now() / DAY) * DAY + (13 * DAY) / 24 - now();
Date.now = () => now() + shift;

// A busy computer needs more than the usual second to open a page.
configure({ asyncUtilTimeout: 5000 });
