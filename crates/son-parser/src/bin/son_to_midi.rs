//! son_to_midi CLI — Convert Notator .SON files to DAW-ready Standard MIDI (.mid).
//!
//! Usage:
//!   son_to_midi [OPTIONS] <PATH>

use son_parser::gm_map::GmMappingMode;
use son_parser::midi_export::{
    export_midi_detailed, export_pattern_to_midi_321, export_ports_to_midi, ExportScope,
    MidiExportOptions, TrackLayout,
};
use son_parser::view::build_song_data;
use son_parser::SonImage;
use std::path::{Path, PathBuf};
use std::process;

#[derive(Clone, Copy, PartialEq, Eq)]
enum CliLayout {
    Channel,
    Slot,
    Port,
    Native321,
}

#[derive(Clone)]
struct CliOptions {
    path: String,
    output: Option<String>,
    output_dir: Option<String>,
    layout: CliLayout,
    scope: ExportScope,
    gm_mapping: GmMappingMode,
    open_loop_repeats: u32,
    include_sysex: bool,
    sanitize_notes: bool,
    include_markers: bool,
    include_text_and_lyrics: bool,
    include_setup_only_channels: bool,
    dry_run: bool,
    force: bool,
    verbose: bool,
}

impl Default for CliOptions {
    fn default() -> Self {
        Self {
            path: String::new(),
            output: None,
            output_dir: None,
            layout: CliLayout::Channel,
            scope: ExportScope::Auto,
            gm_mapping: GmMappingMode::Auto,
            open_loop_repeats: 1,
            include_sysex: false,
            sanitize_notes: true,
            include_markers: true,
            include_text_and_lyrics: true,
            include_setup_only_channels: false,
            dry_run: false,
            force: false,
            verbose: false,
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let opts = parse_args(&args);

    let target = Path::new(&opts.path);
    if !target.exists() {
        eprintln!("Error: {} does not exist", opts.path);
        process::exit(1);
    }

    let son_files = if target.is_file() {
        vec![target.to_path_buf()]
    } else {
        collect_son_files(target)
    };

    if son_files.is_empty() {
        println!("No .SON files found in {}", opts.path);
        process::exit(0);
    }

    println!("Found {} .SON file(s)\n", son_files.len());

    let mut converted = 0u32;
    let mut skipped = 0u32;
    let mut errors = 0u32;

    for sf in &son_files {
        let rel = if target.is_dir() {
            sf.strip_prefix(target)
                .unwrap_or(sf)
                .to_string_lossy()
                .to_string()
        } else {
            sf.file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string()
        };

        let out_path = resolve_output_path(sf, target, &opts);
        if let Some(parent) = out_path.parent() {
            if !parent.as_os_str().is_empty() && !opts.dry_run {
                let _ = std::fs::create_dir_all(parent);
            }
        }

        if out_path.exists() && !opts.force {
            if opts.verbose {
                println!("  SKIP  {} (already exists)", rel);
            }
            skipped += 1;
            continue;
        }

        if opts.dry_run {
            println!("  [DRY] {} -> {}", rel, out_path.display());
            continue;
        }

        match convert_file(sf, &out_path, &opts) {
            Ok((summary, detail)) => {
                converted += 1;
                println!(
                    "  OK    {} -> {}  ({})",
                    rel,
                    out_path.file_name().unwrap_or_default().to_string_lossy(),
                    summary
                );
                if opts.verbose && !detail.is_empty() {
                    println!("{detail}");
                }
            }
            Err(msg) => {
                if msg.contains("Empty file") || msg.contains("No MIDI events") {
                    skipped += 1;
                    println!("  SKIP  {}: {}", rel, msg);
                } else {
                    errors += 1;
                    println!("  ERR   {}: {}", rel, msg);
                }
            }
        }
    }

    let bar = "─".repeat(60);
    println!("\n{}", bar);
    println!("  Converted: {}", converted);
    println!("  Skipped:   {}", skipped);
    println!("  Errors:    {}", errors);
    println!("  Total:     {}", son_files.len());
    println!("{}", bar);

    process::exit(if errors > 0 { 1 } else { 0 });
}

fn resolve_output_path(sf: &Path, target: &Path, opts: &CliOptions) -> PathBuf {
    if target.is_file() {
        if let Some(ref out_file) = opts.output {
            let p = Path::new(out_file);
            if p.is_dir() {
                return p
                    .join(sf.file_name().unwrap_or_default())
                    .with_extension("mid");
            }
            return p.to_path_buf();
        }
    }
    let dir = opts.output_dir.as_deref().or_else(|| {
        if target.is_dir() {
            opts.output.as_deref()
        } else {
            None
        }
    });
    if let Some(out_dir) = dir {
        let rel_mid = if target.is_dir() {
            sf.strip_prefix(target).unwrap_or(sf).with_extension("mid")
        } else {
            PathBuf::from(sf.file_name().unwrap_or_default()).with_extension("mid")
        };
        Path::new(out_dir).join(&rel_mid)
    } else {
        sf.with_extension("mid")
    }
}

fn convert_file(
    son_path: &Path,
    mid_path: &Path,
    opts: &CliOptions,
) -> Result<(String, String), String> {
    let raw = std::fs::read(son_path).map_err(|e| format!("Read error: {}", e))?;
    if raw.is_empty() {
        return Err("Empty file (0 bytes)".to_string());
    }

    let img = SonImage::parse(&raw).map_err(|e| format!("Parse error: {}", e))?;
    let song = build_song_data(&img);
    let song_name = son_path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();

    match opts.layout {
        CliLayout::Native321 => {
            let pat = match opts.scope {
                ExportScope::Pattern(p) => p as u16,
                _ => song.active_pattern_index as u16,
            };
            let midi = export_pattern_to_midi_321(&img, pat)
                .ok_or_else(|| format!("No MIDI events in pattern {}", pat))?;
            std::fs::write(mid_path, &midi).map_err(|e| format!("Write error: {}", e))?;
            let summary = format!(
                "{} bytes, pattern {}, 3.21 native format, {} BPM",
                midi.len(),
                pat,
                song.tempo
            );
            Ok((summary, String::new()))
        }
        CliLayout::Port => {
            let pat = match opts.scope {
                ExportScope::Pattern(p) => Some(p),
                ExportScope::Arrangement => None,
                ExportScope::Auto => (!song.arrange_mode || song.arrangement.is_empty())
                    .then_some(song.active_pattern_index),
                ExportScope::AllPatterns => None,
            };
            if opts.scope == ExportScope::AllPatterns {
                let mut export_opts = to_export_options(opts);
                export_opts.layout = TrackLayout::ByPort;
                let report = export_midi_detailed(&song, &song_name, &export_opts);
                if report.track_count <= 1 {
                    return Err("No MIDI events found".to_string());
                }
                std::fs::write(mid_path, &report.bytes)
                    .map_err(|e| format!("Write error: {}", e))?;
                return Ok(format_report_summary(&song, &report, opts.verbose));
            }
            let midi = export_ports_to_midi(&song, &song_name, pat)
                .ok_or_else(|| "No MIDI events found".to_string())?;
            std::fs::write(mid_path, &midi).map_err(|e| format!("Write error: {}", e))?;
            let summary = format!(
                "{} bytes, port layout, {} BPM, {} PPQN",
                midi.len(),
                song.tempo,
                u16::from(song.file_tick_scale.max(1)) * song.ticks_per_beat
            );
            Ok((summary, String::new()))
        }
        CliLayout::Channel | CliLayout::Slot => {
            let export_opts = to_export_options(opts);
            let report = export_midi_detailed(&song, &song_name, &export_opts);
            if report.note_count == 0 && report.tracks.is_empty() {
                return Err("No MIDI events found".to_string());
            }
            std::fs::write(mid_path, &report.bytes).map_err(|e| format!("Write error: {}", e))?;
            Ok(format_report_summary(&song, &report, opts.verbose))
        }
    }
}

fn to_export_options(opts: &CliOptions) -> MidiExportOptions {
    MidiExportOptions {
        scope: opts.scope,
        layout: match opts.layout {
            CliLayout::Channel => TrackLayout::ByChannel,
            CliLayout::Slot => TrackLayout::BySlot,
            CliLayout::Port | CliLayout::Native321 => TrackLayout::ByPort,
        },
        gm_mapping: opts.gm_mapping,
        custom_map: None,
        open_loop_repeats: opts.open_loop_repeats,
        sanitize_notes: opts.sanitize_notes,
        include_markers: opts.include_markers,
        include_text_and_lyrics: opts.include_text_and_lyrics,
        include_key_signature: true,
        include_sysex: opts.include_sysex,
        include_setup_only_channels: opts.include_setup_only_channels,
        chase_lead_in_setup: true,
        emit_channel_prefix: true,
        emit_instrument_names: true,
    }
}

fn format_report_summary(
    song: &son_parser::types::SongData,
    report: &son_parser::midi_export::ExportReport,
    verbose: bool,
) -> (String, String) {
    let summary = format!(
        "{} bytes, {} track(s), {} notes, {} BPM, {} PPQN, scope={}",
        report.bytes.len(),
        report.track_count,
        report.note_count,
        song.tempo,
        report.ppqn,
        report.scope_used
    );
    if !verbose {
        return (summary, String::new());
    }
    let mut detail = format!(
        "    markers={} tempos={} fixed_hanging={} dropped_orphans={} resolved_overlaps={}\n",
        report.markers,
        report.tempo_changes,
        report.hanging_notes_fixed,
        report.orphan_offs_dropped,
        report.overlaps_resolved
    );
    for (idx, tr) in report.tracks.iter().enumerate() {
        let ch = tr
            .channel
            .map(|c| format!("Ch{:>2}", c + 1))
            .unwrap_or_else(|| " -- ".to_string());
        let port = (b'A' + tr.port.min(5)) as char;
        let prog = if tr.is_drum {
            "Drums".to_string()
        } else if let Some(p) = tr.program {
            format!("PC {p}")
        } else {
            "-".to_string()
        };
        let instr = tr.instrument.as_deref().unwrap_or("-");
        detail.push_str(&format!(
            "    Trk {:>2}: {:<14} Port {} {}  {:<7}  notes={:<4} cc={:<4} ({})\n",
            idx + 1,
            tr.name,
            port,
            ch,
            prog,
            tr.notes,
            tr.controllers,
            instr
        ));
    }
    (summary, detail.trim_end_matches('\n').to_string())
}

fn collect_son_files(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    if let Ok(entries) = walkdir(dir) {
        for entry in entries {
            if let Some(ext) = entry.extension() {
                if ext.eq_ignore_ascii_case("son") {
                    files.push(entry);
                }
            }
        }
    }
    files.sort();
    files
}

fn walkdir(dir: &Path) -> Result<Vec<PathBuf>, std::io::Error> {
    let mut result = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            result.extend(walkdir(&path)?);
        } else {
            result.push(path);
        }
    }
    Ok(result)
}

fn print_help() {
    println!("Usage: son_to_midi [OPTIONS] <PATH>");
    println!();
    println!("Convert Notator .SON files to DAW-ready Standard MIDI (.mid)");
    println!();
    println!("Options:");
    println!("  -o, --output <FILE|DIR>     Output .mid file (single input) or directory");
    println!("      --output-dir <DIR>      Write .mid files into this directory");
    println!("      --layout <MODE>         Track layout: channel (default), slot, port, 321");
    println!("      --scope <MODE>          Export scope: auto (default), arrange, all-patterns");
    println!("      --pattern <1..99>       Export a single pattern number");
    println!("      --gm <MODE>             GM mapping: auto (default), preserve, off");
    println!("      --no-gm                 Disable automatic GM mapping (alias for --gm off)");
    println!("      --open-loops <N>        Loop repeats for unarranged/open rows (1..64, default 1)");
    println!("      --sysex                 Include SysEx dumps in exported MIDI");
    println!("      --raw-notes             Disable DAW note sanitization");
    println!("      --no-markers            Omit arrangement/pattern section markers");
    println!("      --no-lyrics             Omit Text/Lyric meta-events");
    println!("      --keep-empty-channels   Keep setup-only channels with no notes");
    println!("  -n, --dry-run               Preview conversions without writing files");
    println!("  -f, --force                 Overwrite existing .mid files");
    println!("  -v, --verbose               Print track breakdown and sanitizer diagnostics");
    println!("  -h, --help                  Show this help");
}

fn parse_args(args: &[String]) -> CliOptions {
    let mut opts = CliOptions::default();

    let mut i = 1;
    while i < args.len() {
        let arg = args[i].as_str();
        let next = |idx: &mut usize, flag: &str| -> String {
            *idx += 1;
            if *idx >= args.len() {
                eprintln!("Error: {flag} requires a value");
                process::exit(1);
            }
            args[*idx].clone()
        };
        match arg {
            "-o" | "--output" => opts.output = Some(next(&mut i, arg)),
            "--output-dir" => opts.output_dir = Some(next(&mut i, arg)),
            "--layout" => {
                let val = next(&mut i, arg);
                opts.layout = match val.as_str() {
                    "channel" => CliLayout::Channel,
                    "slot" => CliLayout::Slot,
                    "port" => CliLayout::Port,
                    "321" => CliLayout::Native321,
                    _ => {
                        eprintln!("Error: unknown --layout '{val}' (expected channel, slot, port, 321)");
                        process::exit(1);
                    }
                };
            }
            "--scope" => {
                let val = next(&mut i, arg);
                opts.scope = match val.as_str() {
                    "auto" => ExportScope::Auto,
                    "arrange" => ExportScope::Arrangement,
                    "all-patterns" => ExportScope::AllPatterns,
                    _ => {
                        eprintln!("Error: unknown --scope '{val}' (expected auto, arrange, all-patterns)");
                        process::exit(1);
                    }
                };
            }
            "--pattern" => {
                let val = next(&mut i, arg);
                let p: usize = val.parse().unwrap_or_else(|_| {
                    eprintln!("Error: invalid --pattern '{val}'");
                    process::exit(1);
                });
                if !(1..=99).contains(&p) {
                    eprintln!("Error: --pattern must be between 1 and 99");
                    process::exit(1);
                }
                opts.scope = ExportScope::Pattern(p);
            }
            "--gm" => {
                let val = next(&mut i, arg);
                opts.gm_mapping = match val.as_str() {
                    "auto" => GmMappingMode::Auto,
                    "preserve" => GmMappingMode::PreserveExplicit,
                    "off" => GmMappingMode::Off,
                    _ => {
                        eprintln!("Error: unknown --gm '{val}' (expected auto, preserve, off)");
                        process::exit(1);
                    }
                };
            }
            "--no-gm" => opts.gm_mapping = GmMappingMode::Off,
            "--open-loops" => {
                let val = next(&mut i, arg);
                let n: u32 = val.parse().unwrap_or_else(|_| {
                    eprintln!("Error: invalid --open-loops '{val}'");
                    process::exit(1);
                });
                if !(1..=64).contains(&n) {
                    eprintln!("Error: --open-loops must be between 1 and 64");
                    process::exit(1);
                }
                opts.open_loop_repeats = n;
            }
            "--sysex" => opts.include_sysex = true,
            "--raw-notes" => opts.sanitize_notes = false,
            "--no-markers" => opts.include_markers = false,
            "--no-lyrics" => opts.include_text_and_lyrics = false,
            "--keep-empty-channels" => opts.include_setup_only_channels = true,
            "-n" | "--dry-run" => opts.dry_run = true,
            "-f" | "--force" => opts.force = true,
            "-v" | "--verbose" => opts.verbose = true,
            "-h" | "--help" => {
                print_help();
                process::exit(0);
            }
            s if s.starts_with('-') => {
                eprintln!("Error: unknown option '{s}'. Use --help for usage.");
                process::exit(1);
            }
            _ => {
                if opts.path.is_empty() {
                    opts.path = arg.to_string();
                } else {
                    eprintln!("Error: unexpected extra argument '{arg}'");
                    process::exit(1);
                }
            }
        }
        i += 1;
    }

    if opts.path.is_empty() {
        eprintln!("Error: no path specified. Use --help for usage.");
        process::exit(1);
    }

    opts
}
