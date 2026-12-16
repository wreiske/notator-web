//! General MIDI Level 1 instrument names and smart track/channel mapping.
//!
//! Infers appropriate GM programs, drum channel routing (channel 10 / 0-based 9),
//! track names, and instrument labels from track names, port channel names,
//! program comments, and decoded hardware setups (HR-16, Sound Canvas, etc.)
//! without mutating the source `.SON` data.

use crate::types::{HardwareEvent, HardwareMessage, SongData, TrackEvent, MIDI_SOURCES};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// Standard General MIDI Level 1 percussion channel (0-based 9 = MIDI Ch 10).
pub const GM_DRUM_CHANNEL: u8 = 9;

/// Official General MIDI Level 1 instrument names (programs 0–127).
pub const GM_INSTRUMENTS: [&str; 128] = [
    // Piano (0–7)
    "Acoustic Grand Piano",
    "Bright Acoustic Piano",
    "Electric Grand Piano",
    "Honky-tonk Piano",
    "Electric Piano 1",
    "Electric Piano 2",
    "Harpsichord",
    "Clavinet",
    // Chromatic Percussion (8–15)
    "Celesta",
    "Glockenspiel",
    "Music Box",
    "Vibraphone",
    "Marimba",
    "Xylophone",
    "Tubular Bells",
    "Dulcimer",
    // Organ (16–23)
    "Drawbar Organ",
    "Percussive Organ",
    "Rock Organ",
    "Church Organ",
    "Reed Organ",
    "Accordion",
    "Harmonica",
    "Tango Accordion",
    // Guitar (24–31)
    "Acoustic Guitar (nylon)",
    "Acoustic Guitar (steel)",
    "Electric Guitar (jazz)",
    "Electric Guitar (clean)",
    "Electric Guitar (muted)",
    "Overdriven Guitar",
    "Distortion Guitar",
    "Guitar Harmonics",
    // Bass (32–39)
    "Acoustic Bass",
    "Electric Bass (finger)",
    "Electric Bass (pick)",
    "Fretless Bass",
    "Slap Bass 1",
    "Slap Bass 2",
    "Synth Bass 1",
    "Synth Bass 2",
    // Strings (40–47)
    "Violin",
    "Viola",
    "Cello",
    "Contrabass",
    "Tremolo Strings",
    "Pizzicato Strings",
    "Orchestral Harp",
    "Timpani",
    // Ensemble (48–55)
    "String Ensemble 1",
    "String Ensemble 2",
    "Synth Strings 1",
    "Synth Strings 2",
    "Choir Aahs",
    "Voice Oohs",
    "Synth Choir",
    "Orchestra Hit",
    // Brass (56–63)
    "Trumpet",
    "Trombone",
    "Tuba",
    "Muted Trumpet",
    "French Horn",
    "Brass Section",
    "Synth Brass 1",
    "Synth Brass 2",
    // Reed (64–71)
    "Soprano Sax",
    "Alto Sax",
    "Tenor Sax",
    "Baritone Sax",
    "Oboe",
    "English Horn",
    "Bassoon",
    "Clarinet",
    // Pipe (72–79)
    "Piccolo",
    "Flute",
    "Recorder",
    "Pan Flute",
    "Blown Bottle",
    "Shakuhachi",
    "Whistle",
    "Ocarina",
    // Synth Lead (80–87)
    "Lead 1 (square)",
    "Lead 2 (sawtooth)",
    "Lead 3 (calliope)",
    "Lead 4 (chiff)",
    "Lead 5 (charang)",
    "Lead 6 (voice)",
    "Lead 7 (fifths)",
    "Lead 8 (bass + lead)",
    // Synth Pad (88–95)
    "Pad 1 (new age)",
    "Pad 2 (warm)",
    "Pad 3 (polysynth)",
    "Pad 4 (choir)",
    "Pad 5 (bowed)",
    "Pad 6 (metallic)",
    "Pad 7 (halo)",
    "Pad 8 (sweep)",
    // Synth Effects (96–103)
    "FX 1 (rain)",
    "FX 2 (soundtrack)",
    "FX 3 (crystal)",
    "FX 4 (atmosphere)",
    "FX 5 (brightness)",
    "FX 6 (goblins)",
    "FX 7 (echoes)",
    "FX 8 (sci-fi)",
    // Ethnic (104–111)
    "Sitar",
    "Banjo",
    "Shamisen",
    "Koto",
    "Kalimba",
    "Bagpipe",
    "Fiddle",
    "Shanai",
    // Percussive (112–119)
    "Tinkle Bell",
    "Agogo",
    "Steel Drums",
    "Woodblock",
    "Taiko Drum",
    "Melodic Tom",
    "Synth Drum",
    "Reverse Cymbal",
    // Sound Effects (120–127)
    "Guitar Fret Noise",
    "Breath Noise",
    "Seashore",
    "Bird Tweet",
    "Telephone Ring",
    "Helicopter",
    "Applause",
    "Gunshot",
];

/// Return the General MIDI Level 1 instrument name for a 0-based program (0..=127).
pub fn gm_instrument_name(program: u8) -> Option<&'static str> {
    GM_INSTRUMENTS.get(usize::from(program)).copied()
}

/// True when a port/channel name is empty or a Notator factory placeholder.
pub fn is_placeholder_channel_name(name: &str) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("original") {
        return true;
    }
    if let Some(rest) = trimmed.strip_prefix('*') {
        let rest = rest.trim();
        return rest.eq_ignore_ascii_case("ExPort")
            || rest.eq_ignore_ascii_case("LOG3")
            || rest.eq_ignore_ascii_case("UNIT.E")
            || rest.eq_ignore_ascii_case("UNIT.F");
    }
    false
}

/// True when an arrangement or pattern label is empty or a default placeholder.
pub fn is_placeholder_arrange_name(name: &str) -> bool {
    let trimmed = name.trim();
    trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("pattern:")
        || trimmed.eq_ignore_ascii_case("pattern")
        || trimmed.eq_ignore_ascii_case("name")
}

/// Sound category inferred from a track, instrument, or device label.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum SoundKind {
    Program(u8),
    Drum,
}

/// Recognized hardware device class from a track label.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HardwareHint {
    Hr16,
    RolandGs,
    NonGmSynth,
}

/// Controls how automatic General MIDI routing & program pinning is applied during export.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
#[cfg_attr(
    feature = "wasm",
    derive(serde::Serialize, serde::Deserialize),
    serde(rename_all = "camelCase")
)]
pub enum GmMappingMode {
    /// Keep original MIDI channels and programs verbatim (no GM routing or name inference).
    Off,
    /// Route drums to MIDI Ch 10, relocate conflicting Ch 10 melodies, infer GM programs for
    /// unpatched tracks and non-GM synths with single patches, and preserve explicit GM changes.
    #[default]
    Auto,
    /// Same as `Auto` for unpatched tracks and drums, but never override any source that has
    /// an explicit Program Change (even if labeled for a vintage non-GM synth).
    PreserveExplicit,
}

fn normalize_alnum(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn extract_alpha_words(s: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut cur = String::new();
    for ch in s.chars() {
        if ch.is_ascii_alphabetic() {
            cur.push(ch.to_ascii_lowercase());
        } else if !cur.is_empty() {
            words.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        words.push(cur);
    }
    words
}

fn extract_alnum_tokens(s: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() {
            cur.push(ch.to_ascii_lowercase());
        } else if !cur.is_empty() {
            tokens.push(std::mem::take(&mut cur));
        }
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    tokens
}

fn alias_lookup(word: &str) -> Option<SoundKind> {
    use SoundKind::{Drum, Program};
    Some(match word {
        // Generic drums & percussion
        "drum" | "drums" | "drumkit" | "gmdrums" | "kit" | "drms" | "drm" | "drumset"
        | "drumshow" | "perc" | "percs" | "percus" | "percussn" | "percuss" | "percussion"
        | "cym" | "cymb" | "cymbal" | "cymbals" => Drum,
        // Specific drum families
        "kick" | "kicks" | "kik" | "kck" | "kd" | "bd" | "bdrum" | "bassdr" | "bassdrm"
        | "bassdrum" | "kickdrm" | "kickdrum" => Drum,
        "snare" | "snares" | "snaredrm" | "snaredr" | "snaredru" | "snr" | "sn" | "sd" => Drum,
        "hat" | "hats" | "hh" | "hhat" | "chh" | "ohh" | "clhat" | "ophat" | "hihat"
        | "hihats" | "highhat" | "openhat" | "closedhh" => Drum,
        "tom" | "toms" | "tomtom" | "hitom" | "midtom" | "lowtom" | "lotom" | "floortom" => Drum,
        "crash" | "ride" | "splash" | "rim" | "rimshot" | "clap" | "claps" | "handclap"
        | "cowbell" | "conga" | "congas" | "bongo" | "bongos" | "shaker" | "shakers"
        | "maracas" | "cabasa" | "tamb" | "tamborie" | "tambour" | "tambourine"
        | "timbal" | "timbales" | "hitimbal" => Drum,

        // Pianos & keyboards
        "piano" | "pianos" | "pian" | "pno" | "pnoacc" | "pnogliss" | "grandpno"
        | "grandpiano" => Program(0),
        "honky" | "honkytonk" => Program(3),
        "ep" | "epno" | "epian" | "epiano" | "elecpian" | "elecpno" | "electricpiano"
        | "rhodes" | "wurli" | "wurlitz" => Program(4),
        "harpsi" | "harpsich" | "harpsichord" => Program(6),
        "clav" | "clavinet" | "clavi" | "claviacc" => Program(7),

        // Chromatic percussion
        "glock" | "glockenspiel" => Program(9),
        "vibes" | "vibraphone" => Program(11),
        "marimba" => Program(12),
        "xylo" | "xylophon" | "xylophone" => Program(13),
        "bells" | "tubularbells" => Program(14),

        // Organ & accordion
        "organ" | "organs" | "org" | "hammond" | "hamm" | "drawbar" | "drawbarorgan" => Program(16),
        "rockorg" | "rockorgan" => Program(18),
        "churchorg" | "churchorgan" | "pipeorg" | "pipeorgan" => Program(19),
        "accord" | "accordion" => Program(21),
        "harmonica" => Program(22),

        // Guitars
        "nylon" | "nylongtr" | "classicalguitar" => Program(24),
        "guit" | "guitar" | "guitars" | "git" | "gtr" | "gtrs" | "acguit" | "acgtr"
        | "acousticguitar" | "steelgtr" => Program(25),
        "jazzgtr" | "jazzguitar" => Program(26),
        "egtr" | "eguit" | "cleangtr" | "pickguit" | "electricguitar" => Program(27),
        "overdrive" | "odgtr" => Program(29),
        "distgtr" | "distguit" | "distortionguitar" => Program(30),

        // Basses
        "acbass" | "upright" | "acousticbass" => Program(32),
        "bass" | "basses" | "bassline" | "bassgtr" | "ebass" | "elbass" | "electricbass"
        | "fingerbass" => Program(33),
        "pickbass" => Program(34),
        "fretless" => Program(35),
        "slap" | "slapbass" => Program(36),
        "synbass" | "synthbas" | "synthbass" | "sybass" => Program(38),

        // Strings & orchestral
        "vln" | "violin" | "violins" => Program(40),
        "viola" => Program(41),
        "cello" | "celli" => Program(42),
        "contrabass" | "doublebass" | "stringbs" | "stringbass" => Program(43),
        "pizz" | "pizzicato" => Program(45),
        "harp" => Program(46),
        "timp" | "timpani" => Program(47),
        "str" | "strs" | "strgs" | "strng" | "strngs" | "strings" | "string" => Program(48),
        "synstr" | "synthstr" | "synthstrings" => Program(50),

        // Choir & voice
        "choir" | "chorus" | "aah" | "aahs" | "ahh" | "ahhs" | "choirah" | "choirahs" => Program(52),
        "voice" | "voices" | "vox" | "vocal" | "vocals" | "ooh" | "oohs" => Program(53),
        "orchhit" | "orchestralhit" => Program(55),

        // Brass
        "tpt" | "trpt" | "trmp" | "trumpt" | "trumpet" | "trumpets" => Program(56),
        "tbn" | "trombone" | "tromb" => Program(57),
        "tuba" => Program(58),
        "frhorn" | "frenchhorn" => Program(60),
        "brass" | "brasssec" | "brs" | "horns" | "horn" | "brasssection" => Program(61),
        "synbrass" | "synthbrass" | "synbrs" => Program(62),

        // Reed & pipe
        "sopsax" | "sopranosax" => Program(64),
        "sax" | "saxes" | "saxophone" | "altosax" | "asax" => Program(65),
        "tensax" | "tenorsax" | "tsax" => Program(66),
        "barisax" | "baritonesax" => Program(67),
        "oboe" => Program(68),
        "bassoon" => Program(70),
        "clar" | "clarinet" => Program(71),
        "piccolo" => Program(72),
        "flute" | "flutes" | "synflute" => Program(73),
        "panflute" => Program(75),

        // Synths & ethnic
        "square" | "squarelead" => Program(80),
        "sawlead" | "synthlead" | "synlead" | "sawtooth" => Program(81),
        "pad" | "pads" | "warmpad" | "synthpad" => Program(89),
        "sitar" => Program(104),
        "banjo" => Program(105),
        "fiddle" => Program(110),
        "steeldrm" | "steeldrums" => Program(114),

        _ => return None,
    })
}

/// Infer GM sound matches from a Notator track, channel, or program comment name.
///
/// Mirrors `lib/midi/auto-map.ts::sounds`: whole words and known abbreviations,
/// preferring exact GM names and compound phrases (e.g. `"bass drum"` -> `Drum`,
/// `"slap bass"` -> `Program(36)`) before individual words.
pub fn infer_sound_from_name(name: &str) -> Vec<SoundKind> {
    let norm = normalize_alnum(name);
    if norm.is_empty() {
        return Vec::new();
    }
    for (i, gm) in GM_INSTRUMENTS.iter().enumerate() {
        if normalize_alnum(gm) == norm {
            return vec![SoundKind::Program(i as u8)];
        }
    }
    let words = extract_alpha_words(name);
    if words.is_empty() {
        return Vec::new();
    }
    let compound = words.join("");
    if let Some(sound) = alias_lookup(&compound) {
        return vec![sound];
    }
    let mut out = Vec::new();
    for word in &words {
        if let Some(sound) = alias_lookup(word) {
            if !out.contains(&sound) {
                out.push(sound);
            }
        }
    }
    out
}

/// Recognize vintage MIDI hardware names in a track label (e.g. `"HR-16 08"`, `"K1 IC-8"`, `"U-20  02"`).
pub fn recognize_hardware_device(name: &str) -> Option<HardwareHint> {
    let tokens = extract_alnum_tokens(name);
    if tokens.is_empty() {
        return None;
    }
    // Check 1-token forms ("hr16", "k1", "u20", "sc55") and 2-token hyphenated forms ("hr"+"16", "k"+"1", "u"+"20").
    for i in 0..tokens.len() {
        let t = tokens[i].as_str();
        let next = tokens.get(i + 1).map(String::as_str);
        if matches!(t, "hr16" | "hr16b")
            || (t == "hr" && matches!(next, Some("16" | "16b")))
        {
            return Some(HardwareHint::Hr16);
        }
        if matches!(t, "sc55" | "sc88" | "sc155")
            || (t == "sc"
                && matches!(
                    next,
                    Some("55" | "88" | "155" | "power" | "drum" | "setup" | "sex")
                ))
        {
            return Some(HardwareHint::RolandGs);
        }
        if matches!(
            t,
            "k1" | "k1m"
                | "k5"
                | "u20"
                | "u220"
                | "m1"
                | "m1r"
                | "quadraverb"
                | "quadrvrb"
                | "quadvrb"
                | "dx7"
                | "d50"
                | "d110"
                | "mt32"
                | "tx81z"
        ) || (t == "k" && matches!(next, Some("1" | "1m" | "5")))
            || (t == "u" && matches!(next, Some("20" | "220")))
            || (t == "m" && matches!(next, Some("1" | "1r")))
            || (t == "dx" && next == Some("7"))
            || (t == "d" && matches!(next, Some("50" | "110")))
            || (t == "mt" && next == Some("32"))
        {
            return Some(HardwareHint::NonGmSynth);
        }
    }
    None
}

/// Export routing and metadata plan for a single `(port * 16 + channel)` source.
#[derive(Debug, Clone)]
pub struct SourcePlan {
    pub port: u8,
    pub source_channel: u8,
    pub dest_channel: u8,
    pub used_for_notes: bool,
    pub is_drum: bool,
    pub pin_program: Option<u8>,
    pub suppress_source_pc: bool,
    pub track_name: String,
    pub instrument_name: Option<String>,
}

/// Export routing plan across all 96 Notator sources (`6 ports * 16 channels`).
#[derive(Debug, Clone)]
pub struct GmExportPlan {
    pub sources: Vec<SourcePlan>,
}

impl GmExportPlan {
    /// Look up the plan for `(port, source_channel)`.
    pub fn get(&self, port: u8, channel: u8) -> &SourcePlan {
        let idx = usize::from(port.min(5)) * 16 + usize::from(channel & 15);
        &self.sources[idx]
    }
}

#[derive(Default)]
struct LabelStat {
    display: String,
    sounds: Vec<SoundKind>,
    audible_notes: u32,
    muted_notes: u32,
}

#[derive(Default)]
struct SourceEvidence {
    used_for_notes: bool,
    labels: BTreeMap<String, LabelStat>,
    comments: BTreeSet<String>,
    has_explicit_pc: bool,
    first_explicit_pc: Option<u8>,
    distinct_pcs: BTreeSet<u8>,
    hardware_hint: Option<HardwareHint>,
    decoded_gs_program: Option<u8>,
    decoded_gs_drum: bool,
    decoded_gs_conflict: bool,
    decoded_hr16_drum: bool,
    port_instr_name: String,
}

fn is_generic_melodic_label(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "melody" | "mel" | "solo" | "lead" | "part" | "track" | "heldnote" | "fast one" | "fivelets" | "sequence"
    )
}

fn decide_sound<'a>(
    labels: impl Iterator<Item = &'a LabelStat>,
    port_instr: &str,
    comments: &BTreeSet<String>,
    single_pc: bool,
) -> (Option<SoundKind>, bool) {
    let all: Vec<&LabelStat> = labels.collect();
    let recognized: Vec<&LabelStat> = all.iter().copied().filter(|l| !l.sounds.is_empty()).collect();
    let mut hints: Vec<&LabelStat> = recognized
        .iter()
        .copied()
        .filter(|l| l.audible_notes > 0)
        .collect();
    let from_muted = hints.is_empty() && !recognized.is_empty();
    if from_muted {
        hints = recognized;
    }

    let mut owned_fallback: Vec<LabelStat> = Vec::new();
    if hints.is_empty() && !port_instr.is_empty() {
        let s = infer_sound_from_name(port_instr);
        if !s.is_empty() {
            owned_fallback.push(LabelStat {
                display: port_instr.to_string(),
                sounds: s,
                audible_notes: 0,
                muted_notes: 0,
            });
        }
    }
    if hints.is_empty() && owned_fallback.is_empty() && single_pc && !comments.is_empty() && comments.len() <= 32 {
        for c in comments {
            let s = infer_sound_from_name(c);
            if !s.is_empty() {
                owned_fallback.push(LabelStat {
                    display: c.clone(),
                    sounds: s,
                    audible_notes: 1,
                    muted_notes: 0,
                });
            }
        }
    }

    let active_hints: Vec<&LabelStat> = if !hints.is_empty() {
        hints
    } else {
        owned_fallback.iter().collect()
    };

    if active_hints.is_empty() {
        return (None, false);
    }

    let mut choices: Vec<SoundKind> = Vec::new();
    for h in &active_hints {
        for &s in &h.sounds {
            if !choices.contains(&s) {
                choices.push(s);
            }
        }
    }

    // Generic "bass" (33) defers to a more specific bass sound on the same channel (e.g., "stringbs" 43).
    if choices.len() > 1 && choices.contains(&SoundKind::Program(33)) {
        let bass_only = choices.iter().all(|s| match s {
            SoundKind::Program(p) => (32..=39).contains(p) || *p == 43,
            SoundKind::Drum => false,
        });
        let generic_bass = active_hints
            .iter()
            .filter(|h| h.sounds.contains(&SoundKind::Program(33)))
            .all(|h| {
                let low = h.display.trim().to_ascii_lowercase();
                let stem = low.trim_end_matches(|c: char| c.is_ascii_digit() || c.is_ascii_whitespace());
                matches!(stem, "bass" | "basses" | "bassline")
            });
        if bass_only && generic_bass {
            choices.retain(|&s| s != SoundKind::Program(33));
        }
    }

    let mut winner = if choices.len() == 1 { Some(choices[0]) } else { None };
    if choices.len() > 1 && choices.contains(&SoundKind::Drum) {
        let mut drum_notes = 0u32;
        let mut other_notes = 0u32;
        let mut drum_names = 0u32;
        for h in &active_hints {
            let notes = if from_muted { h.muted_notes } else { h.audible_notes };
            if h.sounds.len() == 1 && h.sounds[0] == SoundKind::Drum {
                drum_names += 1;
                drum_notes = drum_notes.saturating_add(notes);
            } else {
                other_notes = other_notes.saturating_add(notes);
            }
        }
        if drum_names >= 2 && drum_notes > 0 && drum_notes >= other_notes.saturating_mul(2) {
            winner = Some(SoundKind::Drum);
        }
    }

    let conflict = choices.len() > 1 && winner.is_none();
    (winner, conflict)
}

/// Build a 96-source General MIDI export plan from `song` without mutating it.
///
/// When `active_pattern_mutes` is `Some`, it restricts which pattern tracks count as
/// audible note sources (matching `auto-map.ts`'s `arrangementMutes` intersection).
pub fn build_gm_plan(
    song: &SongData,
    active_pattern_mutes: Option<&HashMap<usize, u16>>,
    mode: GmMappingMode,
) -> GmExportPlan {
    let mut ev: Vec<SourceEvidence> = (0..MIDI_SOURCES).map(|_| SourceEvidence::default()).collect();

    for port in 0..6usize {
        for ch in 0..16usize {
            let name = song
                .port_instrument_names
                .get(port)
                .and_then(|p| p.get(ch))
                .map(|s| s.trim())
                .unwrap_or("");
            if !is_placeholder_channel_name(name) {
                ev[port * 16 + ch].port_instr_name = name.to_string();
            }
        }
    }

    // Incorporate decoded Roland GS Sound Canvas & HR-16 setups when present.
    if let Some(gs) = &song.sound_canvas {
        for lib in &gs.libraries {
            if !lib.complete_playback {
                continue;
            }
            let port = usize::from(lib.port.min(5));
            for part in &lib.parts {
                if part.channel >= 16 {
                    continue;
                }
                let idx = port * 16 + usize::from(part.channel);
                let se = &mut ev[idx];
                if part.rhythm != 0 {
                    if se.decoded_gs_program.is_some() {
                        se.decoded_gs_conflict = true;
                    }
                    se.decoded_gs_drum = true;
                } else if part.bank == 0 && part.program < 128 {
                    if se.decoded_gs_drum
                        || se.decoded_gs_program.is_some_and(|p| p != part.program)
                    {
                        se.decoded_gs_conflict = true;
                    }
                    se.decoded_gs_program = Some(part.program);
                }
            }
        }
    }
    if let Some(hr16) = &song.hr16 {
        for bank in &hr16.banks {
            let port = usize::from(bank.port.min(5));
            if (1..=16).contains(&bank.memory.channel) {
                let idx = port * 16 + usize::from(bank.memory.channel - 1);
                ev[idx].decoded_hr16_drum = true;
            }
        }
    }

    // Scan all patterns 1..N (respecting active_pattern_mutes if provided for audible notes).
    let mut seen_slots = HashSet::new();
    for pattern in &song.patterns {
        if pattern.index == 0 {
            continue;
        }
        let (in_song, arr_mute_mask) = match active_pattern_mutes {
            Some(map) if !map.is_empty() => match map.get(&pattern.index) {
                Some(&m) => (true, m),
                None => (false, 0),
            },
            _ => (true, 0),
        };
        for track in &pattern.tracks {
            if track.slot > 0 && !seen_slots.insert(track.slot) {
                continue;
            }
            let port = usize::from(track.params.port.min(5));
            let trimmed = track.name.trim();
            let key = trimmed.to_ascii_lowercase();
            let hw = recognize_hardware_device(trimmed);
            let audible = !track.params.muted && (arr_mute_mask & (1u16 << track.track_index)) == 0;

            let mut visit = |events: &[TrackEvent], channels: &[u8], is_lead_in: bool| {
                for (i, event) in events.iter().enumerate() {
                    let rmg_bytes = match event {
                        TrackEvent::Hardware(HardwareEvent {
                            message: HardwareMessage::Rmg { bytes },
                            ..
                        }) => Some(bytes.as_slice()),
                        _ => None,
                    };
                    let rmg_pc = rmg_bytes
                        .filter(|b| b.len() == 2 && (b[0] & 0xF0) == 0xC0)
                        .map(|b| (b[0] & 0x0F, b[1] & 0x7F));
                    let raw_ch = rmg_pc
                        .map(|(c, _)| c)
                        .unwrap_or_else(|| channels.get(i).copied().unwrap_or(track.channel) & 15);
                    let src = port * 16 + usize::from(raw_ch);
                    let se = &mut ev[src];

                    if let Some((_, prog)) = rmg_pc {
                        se.has_explicit_pc = true;
                        if se.first_explicit_pc.is_none() {
                            se.first_explicit_pc = Some(prog);
                        }
                        se.distinct_pcs.insert(prog);
                        if hw.is_some() && se.hardware_hint.is_none() {
                            se.hardware_hint = hw;
                        }
                    } else if let TrackEvent::ProgramChange(pc) = event {
                        se.has_explicit_pc = true;
                        if se.first_explicit_pc.is_none() {
                            se.first_explicit_pc = Some(pc.program & 0x7F);
                        }
                        se.distinct_pcs.insert(pc.program & 0x7F);
                        if hw.is_some() && se.hardware_hint.is_none() {
                            se.hardware_hint = hw;
                        }
                        if let Some(comment) = pc.comment.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
                            if audible && in_song && (is_lead_in || track.loop_ticks == 0 || pc.tick < track.loop_ticks) {
                                se.comments.insert(comment.to_string());
                            }
                        }
                    }

                    if !in_song {
                        continue;
                    }
                    let TrackEvent::NoteOn(on) = event else { continue };
                    if on.velocity == 0 {
                        continue;
                    }
                    if !is_lead_in && track.loop_ticks > 0 && on.tick >= track.loop_ticks {
                        continue;
                    }
                    if audible {
                        se.used_for_notes = true;
                    }
                    if !trimmed.is_empty() {
                        let entry = se.labels.entry(key.clone()).or_insert_with(|| LabelStat {
                            display: trimmed.to_string(),
                            sounds: infer_sound_from_name(trimmed),
                            audible_notes: 0,
                            muted_notes: 0,
                        });
                        if audible {
                            entry.audible_notes = entry.audible_notes.saturating_add(1);
                        } else {
                            entry.muted_notes = entry.muted_notes.saturating_add(1);
                        }
                    }
                }
            };

            visit(&track.lead_in, &track.lead_in_channels, true);
            visit(&track.played, &track.played_channels, false);
        }
    }

    // Decide inferred sound & drum classification per source.
    let mut inferred: Vec<Option<SoundKind>> = vec![None; MIDI_SOURCES];
    let mut is_drum = vec![false; MIDI_SOURCES];
    for idx in 0..MIDI_SOURCES {
        let se = &ev[idx];
        let ch = (idx & 15) as u8;
        let (decided, conflict) = decide_sound(
            se.labels.values(),
            &se.port_instr_name,
            &se.comments,
            se.distinct_pcs.len() == 1,
        );

        let drum = if se.decoded_hr16_drum || se.hardware_hint == Some(HardwareHint::Hr16) {
            true
        } else if !se.decoded_gs_conflict && se.decoded_gs_drum {
            true
        } else if decided == Some(SoundKind::Drum) {
            true
        } else {
            ch == GM_DRUM_CHANNEL
                && !matches!(decided, Some(SoundKind::Program(_)))
                && !conflict
                && !se.has_explicit_pc
                && se.decoded_gs_program.is_none()
        };

        is_drum[idx] = drum;
        inferred[idx] = if drum {
            Some(SoundKind::Drum)
        } else if !se.decoded_gs_conflict && se.decoded_gs_program.is_some() {
            se.decoded_gs_program.map(SoundKind::Program)
        } else {
            decided
        };
    }

    // Route channels per port independently.
    let mut dest_channel: Vec<u8> = (0..MIDI_SOURCES).map(|i| (i & 15) as u8).collect();
    let mut pin_program: Vec<Option<u8>> = vec![None; MIDI_SOURCES];
    let mut suppress_pc = vec![false; MIDI_SOURCES];

    if mode != GmMappingMode::Off {
        for port in 0..6usize {
            let base = port * 16;
            let mut has_drum_on_port = false;
            for ch in 0..16usize {
                let idx = base + ch;
                if ev[idx].used_for_notes && is_drum[idx] {
                    dest_channel[idx] = GM_DRUM_CHANNEL;
                    has_drum_on_port = true;
                    if ev[idx].has_explicit_pc && (ch != GM_DRUM_CHANNEL as usize || ev[idx].hardware_hint == Some(HardwareHint::Hr16) || ev[idx].decoded_hr16_drum) {
                        suppress_pc[idx] = true;
                    }
                }
            }

            // If channel 10 (index 9) carries a melodic part and either drums use ch 10
            // or ch 10 is clearly melodic, relocate it to the first free channel on this port.
            let ch9 = base + GM_DRUM_CHANNEL as usize;
            if ev[ch9].used_for_notes && !is_drum[ch9] {
                let needs_move = has_drum_on_port
                    || matches!(inferred[ch9], Some(SoundKind::Program(_)))
                    || ev[ch9].has_explicit_pc;
                if needs_move {
                    let occupied = |c: usize| -> bool {
                        c == GM_DRUM_CHANNEL as usize
                            || (0..16).any(|src_c| {
                                src_c != GM_DRUM_CHANNEL as usize
                                    && ev[base + src_c].used_for_notes
                                    && dest_channel[base + src_c] as usize == c
                            })
                    };
                    // Prefer completely untouched channels first, then note-less channels.
                    let free = (0..16usize)
                        .find(|&c| !occupied(c) && !ev[base + c].has_explicit_pc)
                        .or_else(|| (0..16usize).find(|&c| !occupied(c)));
                    if let Some(target) = free {
                        dest_channel[ch9] = target as u8;
                    }
                }
            }

            // Pin GM programs for unpatched melodic tracks and (in Auto mode) single-patch non-GM synths.
            for ch in 0..16usize {
                let idx = base + ch;
                let se = &ev[idx];
                if !se.used_for_notes || dest_channel[idx] == GM_DRUM_CHANNEL {
                    continue;
                }
                if let Some(SoundKind::Program(prog)) = inferred[idx] {
                    if !se.has_explicit_pc {
                        pin_program[idx] = Some(prog);
                    } else if mode == GmMappingMode::Auto
                        && se.hardware_hint == Some(HardwareHint::NonGmSynth)
                        && se.distinct_pcs.len() == 1
                    {
                        pin_program[idx] = Some(prog);
                        suppress_pc[idx] = true;
                    }
                }
            }
        }
    }

    // Build readable track and instrument names for each source.
    let mut sources = Vec::with_capacity(MIDI_SOURCES);
    for idx in 0..MIDI_SOURCES {
        let port = (idx >> 4) as u8;
        let source_channel = (idx & 15) as u8;
        let dest = dest_channel[idx];
        let se = &ev[idx];
        let drum = is_drum[idx];
        let pin = pin_program[idx];

        let track_name = if !se.port_instr_name.is_empty() {
            se.port_instr_name.clone()
        } else if drum && se.labels.len() > 3 {
            if se.hardware_hint == Some(HardwareHint::Hr16) || se.decoded_hr16_drum {
                "Drums (HR-16)".to_string()
            } else {
                "Drums".to_string()
            }
        } else if !se.labels.is_empty() {
            let mut ranked: Vec<&LabelStat> = se.labels.values().collect();
            ranked.sort_by(|a, b| {
                let a_spec = (!a.sounds.is_empty() && !is_generic_melodic_label(&a.display)) as u8;
                let b_spec = (!b.sounds.is_empty() && !is_generic_melodic_label(&b.display)) as u8;
                (
                    b.audible_notes > 0,
                    b_spec,
                    b.audible_notes,
                    b.muted_notes,
                )
                    .cmp(&(
                        a.audible_notes > 0,
                        a_spec,
                        a.audible_notes,
                        a.muted_notes,
                    ))
            });
            if drum && ranked.len() > 1 {
                let names: Vec<&str> = ranked.iter().take(3).map(|l| l.display.as_str()).collect();
                names.join(" / ")
            } else {
                ranked[0].display.clone()
            }
        } else if drum {
            "Drums".to_string()
        } else if let Some(p) = pin.or(se.first_explicit_pc) {
            gm_instrument_name(p)
                .map(str::to_string)
                .unwrap_or_else(|| format!("Ch {}", dest + 1))
        } else {
            format!("Ch {}", dest + 1)
        };

        let instrument_name = if drum && dest == GM_DRUM_CHANNEL {
            Some("GM Drums".to_string())
        } else if let Some(p) = pin.or_else(|| (!drum && !suppress_pc[idx]).then_some(se.first_explicit_pc).flatten()) {
            gm_instrument_name(p).map(str::to_string)
        } else if !se.port_instr_name.is_empty() {
            Some(se.port_instr_name.clone())
        } else {
            None
        };

        sources.push(SourcePlan {
            port,
            source_channel,
            dest_channel: dest,
            used_for_notes: se.used_for_notes,
            is_drum: drum,
            pin_program: pin,
            suppress_source_pc: suppress_pc[idx],
            track_name,
            instrument_name,
        });
    }

    GmExportPlan { sources }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sound_inference_avoids_substring_false_positives_and_prefers_compounds() {
        assert_eq!(infer_sound_from_name("bassoon"), vec![SoundKind::Program(70)]);
        assert_eq!(infer_sound_from_name("bass drum"), vec![SoundKind::Drum]);
        assert_eq!(infer_sound_from_name("k-1piano"), vec![SoundKind::Program(0)]);
        assert_eq!(infer_sound_from_name("Pad 4 (choir)"), vec![SoundKind::Program(91)]);
        assert_eq!(infer_sound_from_name("stringbs"), vec![SoundKind::Program(43)]);
        assert_eq!(infer_sound_from_name("elecpian"), vec![SoundKind::Program(4)]);
        assert_eq!(infer_sound_from_name("hitimbal"), vec![SoundKind::Drum]);
    }

    #[test]
    fn hardware_recognition_identifies_vintage_devices() {
        assert_eq!(recognize_hardware_device("HR-16 08"), Some(HardwareHint::Hr16));
        assert_eq!(recognize_hardware_device("K1 IC-8"), Some(HardwareHint::NonGmSynth));
        assert_eq!(recognize_hardware_device("U-20  02"), Some(HardwareHint::NonGmSynth));
        assert_eq!(recognize_hardware_device("SC-55"), Some(HardwareHint::RolandGs));
        assert_eq!(recognize_hardware_device("Piano"), None);
    }
}
