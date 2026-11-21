import type { Clock } from "@app/ports/clock";
import { formatVersion } from "@domain/game/version";
import { PerformanceClock } from "@infra/browser/performance-clock";
import { version } from "../package.json";

const clock: Clock = new PerformanceClock();
const versionLabel = formatVersion(version);

const title = document.createElement("h1");
title.textContent = "Светоч — в разработке";

const versionLine = document.createElement("p");
versionLine.textContent = versionLabel;

const screen = document.createElement("main");
screen.append(title, versionLine);
document.body.append(screen);

console.log(`Светоч ${versionLabel} · ${clock.now().toFixed(1)} мс от начала навигации`);
