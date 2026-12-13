const test = require("node:test");
const assert = require("node:assert/strict");
require("./register.cjs");
const { autoMap, setSound, songMap, routeChannels } = require("../lib/midi/channel-map.ts");

function setup() {
  const original = {
    channels: Array.from({ length: 16 }, (_, i) => i),
    programs: Array(16).fill(0), volumes: Array(16).fill(97), pans: Array(16).fill(55),
  };
  const suggestions = original.channels.map(() => ({
    drum: false, program: null, used: false, hasProgramChange: false, conflict: false, names: [],
  }));
  return { original, suggestions };
}

test("a manual patch survives Auto Map and a per-channel restore leaves other edits intact", () => {
  const { original, suggestions } = setup();
  original.programs[1] = 17;
  suggestions[0].program = 33;
  suggestions[1].program = 61;
  suggestions[2].drum = true;
  const edited = setSound(songMap(original), 0, 35, original);
  const result = autoMap(edited, suggestions, original);
  assert.deepEqual(result.config.programs.slice(0, 3), [35, 61, 0]);
  assert.deepEqual([...result.overrides], [0, 1, 2]);
  assert.deepEqual(result.config.volumes, original.volumes);
  assert.deepEqual(result.config.pans, original.pans);
  assert.deepEqual(original.programs.slice(0, 3), [0, 17, 0]);
  const restored = setSound(result, 1, "original", original);
  assert.deepEqual(restored.config.programs.slice(0, 3), [35, 17, 0]);
  assert.deepEqual([...restored.overrides], [0, 2]);
  assert.ok(restored.drums.has(2));
  assert.equal(songMap(original).config.channels[2], 2);
});

test("GM channel 10 takes multiple kits and relocates a displaced melody without changing source data", () => {
  const { original, suggestions } = setup();
  suggestions[1].drum = suggestions[8].drum = true;
  suggestions[9].program = 16;
  const map = autoMap(songMap(original), suggestions, original);
  assert.deepEqual([...map.drums], [1, 8]);
  assert.equal(map.config.channels[1], 9);
  assert.equal(map.config.channels[8], 9);
  assert.equal(map.config.channels[9], 1);
  assert.equal(map.config.programs[9], 16);
  assert.equal(original.channels[9], 9);
});

test("moving a melodic channel 10 with no kits avoids active channels and explicit program changes", () => {
  const { original, suggestions } = setup();
  suggestions[0].used = true;
  suggestions[1].hasProgramChange = true;
  suggestions[9].program = 61;
  const map = autoMap(songMap(original), suggestions, original);
  assert.equal(map.config.channels[9], 2);
  assert.equal(map.config.channels[2], 9);
  assert.equal(map.config.channels[0], 0);
  assert.equal(map.config.channels[1], 1);
  suggestions.forEach(s => s.used = true);
  assert.equal(routeChannels(map, suggestions).config.channels[9], 9);
});

test("local-only bank mapping preserves preexisting MIDI destinations", () => {
  const { original, suggestions } = setup();
  [original.channels[0], original.channels[10]] = [10,0];
  suggestions[0] = {
    ...suggestions[0], used:true, drum:true,
    profile:{gs:{rhythm:1},port:0,channel:0,name:"Standard"},
  };
  const result = autoMap(songMap(original),suggestions,original);
  assert.deepEqual(result.config.channels,[10,1,2,3,4,5,6,7,8,9,0,11,12,13,14,15]);
  assert.deepEqual([...result.overrides],[]);
});

test("staging a local kit leaves custom destinations and explicit GM assignments unchanged", () => {
  const { localVoice, stageLocalParts } = require("../lib/midi/channel-map.ts");
  const { original, suggestions } = setup();
  [original.channels[8], original.channels[3]] = [3,8];
  const kit = { name:"HR-16", channel:8, port:1, hr16Kit:0, triggers:[{note:40,gm:36}] };
  const originalMap = songMap(original);
  const first = routeChannels(stageLocalParts(originalMap,[kit]),suggestions);
  assert.equal(localVoice(first,8,1).drum,true);
  assert.equal(localVoice(first,8,0),undefined);
  assert.deepEqual(first.config,original);
  assert.equal(originalMap.profiles.length,0);
  const manual = routeChannels(setSound(first,8,39,original),suggestions);
  const layered = routeChannels(stageLocalParts(manual,[kit,{...kit,port:4}]),suggestions);
  assert.deepEqual(layered.config,manual.config);
  assert.deepEqual([...layered.overrides],[8]);
  assert.equal(layered.profiles.length,2);
  assert.equal(localVoice(layered,8,1).drum,true);
  assert.deepEqual(routeChannels(setSound(layered,8,"original",original),suggestions).config,original);
});
