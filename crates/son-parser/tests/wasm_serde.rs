//! Verify Rust <-> TypeScript (`lib/son-parser/types.ts`) serde JSON field
//! names and round-trips for all Loop 1–5 WASM-exposed structs.

#![cfg(feature = "wasm")]

use son_parser::file_ops::LoadPatReport;
use son_parser::functions::copy::{ArrToPattOptions, ChannelMismatch, SegmentCopyOptions};
use son_parser::functions::events::MultiTransformOptions;
use son_parser::functions::process::{AttrFilterMode, NoteAttrParams, ProcessDataParams};
use son_parser::midi_import::MidiImportReport;
use son_parser::options::{
    FittimeState, GlobalScoreParams, InputHandling, InputPortConfig, MidiMeaning, SongFlags,
    TrackDisplayParams,
};
use son_parser::quantize::QuantizeMode;
use son_parser::song::TrackParams;

#[test]
fn ts_camel_case_schema_matches_rust_serde() {
    // ProcessDataParams partial JS object (defaults fill omitted fields)
    let p: ProcessDataParams = serde_json::from_str(
        r#"{"transpose": 5, "enTranspose": true, "quantizeMode": "musicalII", "enSubtickReset": true}"#,
    )
    .unwrap();
    assert_eq!(p.transpose, 5);
    assert!(p.en_transpose && p.en_subtick_reset);
    assert_eq!(p.quantize_mode, QuantizeMode::MusicalII);
    let q_i: QuantizeMode = serde_json::from_str(r#""musicalI""#).unwrap();
    assert_eq!(q_i, QuantizeMode::MusicalI);

    // NoteAttrParams partial JS object
    let na: NoteAttrParams = serde_json::from_str(
        r#"{"channelEqual": 2, "pitchMode": "inside", "pitchLo": 48, "pitchHi": 72, "attr1Enharmonic": -1, "attr10Glyph": 3}"#,
    )
    .unwrap();
    assert_eq!(na.channel_equal, Some(2));
    assert_eq!(na.pitch_mode, AttrFilterMode::Inside);
    assert_eq!(na.attr1_enharmonic, Some(-1));
    assert_eq!(na.attr10_glyph, Some(3));

    // SegmentCopyOptions, ArrToPattOptions, MultiTransformOptions
    let sc: SegmentCopyOptions = serde_json::from_str(
        r#"{"srcStart": 0, "srcEnd": 768, "dstStart": 768, "repeats": 2, "replace": true}"#,
    )
    .unwrap();
    assert_eq!(sc.repeats, 2);

    let a2p: ArrToPattOptions = serde_json::from_str(
        r#"{"startTick": 0, "endTick": 3072, "chain": 0, "dstPat": 2, "startTrk": 0, "endTrk": 15, "replaceExisting": true, "onChannelMismatch": "accept"}"#,
    )
    .unwrap();
    assert_eq!(a2p.on_channel_mismatch, ChannelMismatch::Accept);

    let mt: MultiTransformOptions = serde_json::from_str(
        r#"{"fromPattern": 1, "toPattern": 4, "allChannels": true, "includeMuted": false}"#,
    )
    .unwrap();
    assert_eq!((mt.from_pattern, mt.to_pattern), (1, 4));

    // SongFlags exact TS keys
    let sf_json = serde_json::to_value(SongFlags::default()).unwrap();
    for k in [
        "tracks32PerPattern",
        "lengthTimeDisplay",
        "delayInMsDisplay",
        "flag32bBit3Inv",
        "flag32bBit4",
        "flag32bBit5",
        "flag32bBit6",
        "midiRemoteControl",
        "hiRes1536",
        "midiClockTxOff",
        "midiResetOnStop",
        "swapMouseButtons",
        "suppressActiveSensing",
        "displaySyncMode",
        "sysexThru",
        "flag32a",
        "captureFlag32c",
        "captureRange",
        "captureWeak",
        "slot7Flags1282",
    ] {
        assert!(sf_json.get(k).is_some(), "missing SongFlags key {k}");
    }
    let _: SongFlags = serde_json::from_value(sf_json).unwrap();

    // GlobalScoreParams exact TS keys
    let gsp = GlobalScoreParams {
        scale: 50,
        nibble_a: 3,
        nibble_b: 3,
        nibble_c: 1,
        nibble_d: 5,
        layout_words: [0, 0],
        flag_0: false,
        flag_1: false,
        flag_4: false,
        global_long1: 0xC00,
        global_long2: 0x0100_0104,
    };
    let gsp_json = serde_json::to_value(&gsp).unwrap();
    for k in [
        "scale",
        "nibbleA",
        "nibbleB",
        "nibbleC",
        "nibbleD",
        "layoutWords",
        "flag0",
        "flag1",
        "flag4",
        "globalLong1",
        "globalLong2",
    ] {
        assert!(gsp_json.get(k).is_some(), "missing GlobalScoreParams key {k}");
    }
    assert_eq!(serde_json::from_value::<GlobalScoreParams>(gsp_json).unwrap(), gsp);

    // TrackDisplayParams exact TS keys
    let tdp = TrackDisplayParams {
        flag_0b_bit5: false,
        drum_map_names: true,
        raw_1f: 0,
        staff_mode: 1,
        flag_20_bit6: false,
        upper_voice: 0,
        flag_23_bit7: false,
        lower_voice: 0,
        flag_24_bit7: false,
        raw_25: 0,
        display_quantize: 0,
        flags_26_hi: 0,
        raw_27: 0,
        upper_transpose: 0,
        lower_transpose: 0,
        raw_2a: 0,
        raw_2b: 0,
    };
    let tdp_json = serde_json::to_value(&tdp).unwrap();
    for k in [
        "flag0bBit5",
        "drumMapNames",
        "raw1f",
        "staffMode",
        "flag20Bit6",
        "upperVoice",
        "flag23Bit7",
        "lowerVoice",
        "flag24Bit7",
        "raw25",
        "displayQuantize",
        "flags26Hi",
        "raw27",
        "upperTranspose",
        "lowerTranspose",
        "raw2a",
        "raw2b",
    ] {
        assert!(tdp_json.get(k).is_some(), "missing TrackDisplayParams key {k}");
    }
    assert_eq!(serde_json::from_value::<TrackDisplayParams>(tdp_json).unwrap(), tdp);

    // MidiMeaning, InputHandling, FittimeState, LoadPatReport, MidiImportReport, TrackParams
    let mm_json = serde_json::to_value(MidiMeaning::default()).unwrap();
    assert!(mm_json.get("velocityOffsets").is_some() && mm_json.get("initSentinel").is_some());
    let _: MidiMeaning = serde_json::from_value(mm_json).unwrap();

    let ih = InputHandling {
        ports: [InputPortConfig::default(); 3],
        sysex_thru: true,
        thru_mode_byte: 0xFF,
    };
    let ih_json = serde_json::to_value(ih).unwrap();
    assert!(ih_json.get("ports").is_some() && ih_json.get("sysexThru").is_some());
    assert_eq!(serde_json::from_value::<InputHandling>(ih_json).unwrap(), ih);

    let ft_json = serde_json::to_value(FittimeState::default()).unwrap();
    for k in ["startTick", "endTick", "smpteSubframes", "tempo10000"] {
        assert!(ft_json.get(k).is_some(), "missing FittimeState key {k}");
    }
    let _: FittimeState = serde_json::from_value(ft_json).unwrap();

    let lp_json = serde_json::to_value(LoadPatReport::default()).unwrap();
    assert!(lp_json.get("loadedSlots").is_some() && lp_json.get("skippedOccupied").is_some());

    let mi_json = serde_json::to_value(MidiImportReport::default()).unwrap();
    assert!(mi_json.get("filePpqn").is_some() && mi_json.get("importedSlots").is_some());

    // Backwards-compat: TrackParams without `channelFilter` still deserializes cleanly!
    let tp: TrackParams = serde_json::from_str(
        r#"{"muted":false,"eventFilter":0,"channel":1,"port":0,"quantize":10,"transpose":0,"velocity":0,"compress":0,"groove":0,"lowestNote":0,"highestNote":0,"delay":0,"loopLen":0,"ghostOf":0,"name":"Test"}"#,
    )
    .unwrap();
    assert!(!tp.channel_filter);

    // Loop 8: TempoTransformOp & TempoInterpreterConfig
    use son_parser::tempo::{TempoInterpreterConfig, TempoTransformOp};
    let tt_op: TempoTransformOp = serde_json::from_str(
        r#"{"op":"linearRampByTick","startTick":0,"endTick":768,"start10000":1000000,"end10000":1400000}"#,
    )
    .unwrap();
    assert!(matches!(tt_op, TempoTransformOp::LinearRampByTick { .. }));
    let ti_json = serde_json::to_value(TempoInterpreterConfig::default()).unwrap();
    for k in ["active", "tapStepTicks", "tapStepIndex", "responseShift", "maxStepBpm100", "smoothNoSnap", "windowTicks", "debounceTicks"] {
        assert!(ti_json.get(k).is_some(), "missing TempoInterpreterConfig key {k}");
    }
    let _: TempoInterpreterConfig = serde_json::from_value(ti_json).unwrap();

    // Loop 9: ScoreFonts, ScoreFontStyles, PrintPageLayout, TrackStaffStyle, SingleNoteAttributes
    use son_parser::score_layout::*;
    let sf_fonts = serde_json::to_value(ScoreFonts::default()).unwrap();
    assert!(sf_fonts.get("directory").is_some() && sf_fonts.get("slots").is_some());
    let _: ScoreFonts = serde_json::from_value(sf_fonts).unwrap();

    let sfs = serde_json::to_value(ScoreFontStyles::default()).unwrap();
    for k in ["styles", "textStyleA", "globalFlag", "textStyleB"] {
        assert!(sfs.get(k).is_some(), "missing ScoreFontStyles key {k}");
    }
    let _: ScoreFontStyles = serde_json::from_value(sfs).unwrap();

    let sna = serde_json::to_value(SingleNoteAttributes::default()).unwrap();
    for k in [
        "enharmonicShift",
        "ntupletDir",
        "independentNote",
        "miniatureSize",
        "tieDir",
        "beamMode",
        "stemDir",
        "syncopation",
        "disableInterpretation",
        "accidentalDistance",
        "ntupletEnabled",
        "ntupletCount",
        "ntupletBaseDur",
        "xOffset",
    ] {
        assert!(sna.get(k).is_some(), "missing SingleNoteAttributes key {k}");
    }
    let _: SingleNoteAttributes = serde_json::from_value(sna).unwrap();

    // Loop 10: RmgTemplate, LoadSetupFlags, SysExHandshake
    use son_parser::rmg::{LoadSetupFlags, RmgTemplate};
    use son_parser::sysex::SysExHandshake;
    let rmg_t = serde_json::to_value(RmgTemplate::control_change(0, 7)).unwrap();
    for k in ["status", "body", "switchMode", "minOrOff", "maxOrOn"] {
        assert!(rmg_t.get(k).is_some(), "missing RmgTemplate key {k}");
    }
    let _: RmgTemplate = serde_json::from_value(rmg_t).unwrap();

    let lsf = serde_json::to_value(LoadSetupFlags::default()).unwrap();
    for k in ["instrumentNames", "transformPresets", "rmgTemplates", "rmgSnapshots", "hyperEditSets", "scoreFontsAndStyles", "adaptiveGrooves", "extendedSetup"] {
        assert!(lsf.get(k).is_some(), "missing LoadSetupFlags key {k}");
    }
    let _: LoadSetupFlags = serde_json::from_value(lsf).unwrap();

    let hs: SysExHandshake = serde_json::from_str(r#"{"kind":"waitBytesContinue","count":4}"#).unwrap();
    assert_eq!(hs, SysExHandshake::WaitBytesContinue { count: 4 });

    use son_parser::gm_map::GmMappingMode;
    assert_eq!(
        serde_json::from_str::<GmMappingMode>(r#""preserveExplicit""#).unwrap(),
        GmMappingMode::PreserveExplicit
    );
    assert_eq!(serde_json::to_value(GmMappingMode::Auto).unwrap(), "auto");
}
