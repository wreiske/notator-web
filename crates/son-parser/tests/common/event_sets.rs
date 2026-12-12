//! Transform-set presets for the event-function checks, shared by
//! `tests/functions_events.rs` and `examples/fn_apply_events.rs`.
#![allow(dead_code)]

use son_parser::functions::events::*;
use son_parser::image::BlockData;
use son_parser::SonImage;

/// The factory set (as found in the demo songs).
pub const FACTORY: [u8; SET_LEN] = {
    let mut b = [0u8; SET_LEN];
    b[0] = 1;
    b[0x18] = 0x90;
    b[0x1F] = 0x90;
    b[0x22] = 0xFF;
    b[0x23] = 0xFE;
    b[0x24] = 0xFF;
    b[0x25] = 0xFD;
    b[0x26] = 0xFF;
    b[0x27] = 0xFC;
    b[0x28] = 0xFF;
    b[0x29] = 0xFF;
    b[0x38] = 0x27;
    b[0x39] = 0x10;
    b
};

pub fn preset(name: &str) -> TransformSet {
    let mut s = TransformSet::from_bytes(&FACTORY);
    let bar = 768;
    match name {
        // Delete / Keep
        "d_keys" => {
            s.mode = SetMode::Delete;
            s.data1_cond = Cond::Inside;
            s.data1 = (60, 72);
        }
        "d_keys_out" => {
            s.mode = SetMode::Delete;
            s.data1_cond = Cond::Outside;
            s.data1 = (48, 72);
        }
        "d_ctrl" => {
            s.mode = SetMode::Delete;
            s.status = 0xB0;
        }
        "d_cpress" => {
            s.mode = SetMode::Delete;
            s.status = 0xD0;
        }
        "d_pos" => {
            s.mode = SetMode::Delete;
            s.status_cond = false;
            s.position_cond = Cond::Inside;
            s.position = (bar, 3 * bar);
        }
        "d_pos_out" => {
            s.mode = SetMode::Delete;
            s.position_cond = Cond::Outside;
            s.position = (bar, 3 * bar);
        }
        "d_pos_eq" => {
            s.mode = SetMode::Delete;
            s.status_cond = false;
            s.position_cond = Cond::Equal;
            s.position = (0, 0);
        }
        "d_vel" => {
            s.mode = SetMode::Delete;
            s.data2_cond = Cond::Outside;
            s.data2 = (40, 100);
        }
        "d_vel_in" => {
            s.mode = SetMode::Delete;
            s.data2_cond = Cond::Inside;
            s.data2 = (64, 90);
        }
        "d_len" => {
            s.mode = SetMode::Delete;
            s.length_cond = Cond::Inside;
            s.length = (0, 96);
        }
        "d_len_eq" => {
            s.mode = SetMode::Delete;
            s.length_cond = Cond::Equal;
            s.length = (96, 0);
        }
        "d_len_out" => {
            s.mode = SetMode::Delete;
            s.length_cond = Cond::Outside;
            s.length = (48, 200);
        }
        "d_sub" => {
            s.mode = SetMode::Delete;
            s.subposition_cond = Cond::Inside;
            s.subposition = (1, 192);
        }
        "d_sub_out" => {
            s.mode = SetMode::Delete;
            s.status_cond = false;
            s.subposition_cond = Cond::Outside;
            s.subposition = (0, 384);
        }
        "d_ch" => {
            s.mode = SetMode::Delete;
            s.status_cond = false;
            s.channel_cond = Cond::Inside;
            s.channel = (1, 4);
        }
        "d_all" => {
            s.mode = SetMode::Delete;
            s.status_cond = false;
        }
        "d_off8" => {
            s.mode = SetMode::Delete;
            s.status = 0x80;
        }
        "d_off9" => {
            s.mode = SetMode::Delete;
            s.result_status = 0x80;
        }
        // Transform
        "t_transpose" => {
            s.process = 2;
            s.op_add = true;
            s.add = 12;
        }
        "t_down" => {
            s.process = 2;
            s.op_add = true;
            s.add = -70;
        }
        "t_vel_mul" => {
            s.process = 3;
            s.op_mul = true;
            s.mul = 5000;
            s.op_add = true;
            s.add = 30;
        }
        "t_vel_fix" => {
            s.result_data2 = Result16::Value(100);
        }
        "t_vel_big" => {
            s.process = 3;
            s.op_mul = true;
            s.mul = 25000;
        }
        "t_chan" => {
            s.result_channel = Result16::Value(3);
        }
        "t_len" => {
            s.result_length = 48;
        }
        "t_len_proc" => {
            s.process = 4;
            s.op_mul = true;
            s.mul = 20000;
        }
        "t_pos" => {
            s.process = 5;
            s.op_add = true;
            s.add = 96;
        }
        "t_pos_back" => {
            s.process = 5;
            s.op_add = true;
            s.add = -50;
        }
        "t_to_ctrl" => {
            s.result_status = 0xB0;
        }
        "t_ctrl_to_note" => {
            s.status = 0xB0;
            s.result_status = 0x90;
        }
        "t_ctrl" => {
            s.status = 0xB0;
            s.process = 3;
            s.op_add = true;
            s.add = -20;
        }
        "t_ramp" => {
            s.process = 3;
            s.op_ramp = true;
            s.start = 10;
            s.end = 120;
            s.position_cond = Cond::Inside;
            s.position = (0, 8 * bar);
            s.result_data2 = Result16::Field(-4);
        }
        "t_ramp_step" => {
            s.process = 3;
            s.op_ramp = true;
            s.start = 0;
            s.end = -5;
        }
        "t_map" => {
            s.process = 2;
            s.op_map = true;
            s.map = 0;
        }
        "t_swap" => {
            // velocity from the key, key from the velocity
            s.result_data1 = Result16::Field(-4);
            s.result_data2 = Result16::Field(-3);
        }
        "t_all_ch" => {
            s.status_cond = false;
            s.result_channel = Result16::Value(5);
        }
        "t_all_pos" => {
            s.status_cond = false;
            s.process = 5;
            s.op_add = true;
            s.add = 10;
        }
        // Universal map 2 is written reversed by `prep` (127 - i).
        "t_map2" => {
            s.process = 3;
            s.op_map = true;
            s.map = 2;
        }
        // Past the end of map 2: the index runs into map 3.
        "t_map2_add" => {
            s.process = 2;
            s.op_add = true;
            s.add = 100;
            s.op_map = true;
            s.map = 2;
        }
        "t_puser" => {
            s.status = 0x70;
            s.result_status = 0x70;
            s.process = 3;
            s.op_add = true;
            s.add = 5;
        }
        "t_puser_fix" => {
            s.status = 0x70;
            s.result_status = 0x70;
            s.result_data2 = Result16::Value(200);
        }
        "t_puser_small" => {
            s.status = 0x70;
            s.result_status = 0x70;
            s.result_data2 = Result16::Value(50);
        }
        "factory" => {}
        p => panic!("unknown preset {p}"),
    }
    s
}

/// Store preset `name` as transform set `index` of `img` (before any load
/// upgrade), as `fn_apply_events prep` does. The `t_map2*` presets also
/// write universal map 2 (slot-7 body 0x958 + 2 * 128) reversed.
pub fn prepare(img: &mut SonImage, name: &str, index: usize) {
    assert!(store_transform_set(img, index, &preset(name)), "no slot 7");
    if name.starts_with("t_map2") {
        let i = img.block_index(7).unwrap();
        if let BlockData::Raw(r) = &mut img.blocks[i].data {
            for k in 0..128 {
                r[0x2C + 0x958 + 256 + k] = 127 - k as u8;
            }
        }
    }
}

// Use deterministic, varied settings to check real songs while keeping
// the song-side Transform banks untouched. Each worker call starts at the
// first event of a different track. No selection table is shared with Rust.
pub fn model(suite: &str, key: u32, first: &son_parser::image::Event) -> TransformSet {
    let names: &[&str] = match suite {
        "delete" => &[
            "d_keys",
            "d_keys_out",
            "d_ctrl",
            "d_cpress",
            "d_pos",
            "d_pos_out",
            "d_pos_eq",
            "d_vel",
            "d_vel_in",
            "d_len",
            "d_len_eq",
            "d_len_out",
            "d_sub",
            "d_sub_out",
            "d_ch",
            "d_all",
            "d_off8",
            "d_off9",
        ],
        "transcopy" => &[
            "t_transpose",
            "t_down",
            "t_pos",
            "t_chan",
            "t_len",
            "t_ramp",
            "t_vel_mul",
            "t_to_ctrl",
            "t_map",
            "t_swap",
            "t_ctrl",
        ],
        _ => &[
            "t_transpose",
            "t_down",
            "t_vel_mul",
            "t_vel_fix",
            "t_vel_big",
            "t_chan",
            "t_len",
            "t_len_proc",
            "t_pos",
            "t_pos_back",
            "t_to_ctrl",
            "t_ctrl_to_note",
            "t_ctrl",
            "t_ramp",
            "t_ramp_step",
            "t_map",
            "t_swap",
            "t_all_ch",
            "t_all_pos",
            "t_map2",
            "t_map2_add",
            "t_puser",
            "t_puser_fix",
            "t_puser_small",
        ],
    };
    let mut set = preset(names[key as usize % names.len()]);
    if suite == "transcopy" {
        set.mode = SetMode::Copy;
    }
    // Every third input also checks a per-track channel condition.
    if (key as usize / names.len()) % 3 == 0 {
        set.channel_cond = son_parser::functions::events::Cond::Equal;
        set.channel.0 = first.channel();
    }
    set
}
