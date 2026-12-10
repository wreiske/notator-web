//! Delete/Keep Events, Transform and Check: Duplicated against Notator SL
//! 3.21 itself.
//!
//! Each case is a demo song, a track slot, a function, the transform-set
//! preset stored (see `common/event_sets.rs`) as the current set, and the
//! content hash (see `common`) of the song 3.21 saved after loading the
//! prepared demo and running that function on that track in an emulator.
//! The arrangement's screen state (slot 3 header 0x16..0x1C), which the
//! program's dialogs change, is taken from the demo before hashing.

mod common;
#[path = "common/event_sets.rs"]
mod event_sets;

use common::content_hash;
use son_parser::functions::events::*;
use son_parser::SonImage;
use std::path::Path;

fn demo(song: &str) -> SonImage {
    let p = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../public/demos")
        .join(song);
    SonImage::parse(&std::fs::read(p).unwrap()).unwrap()
}

#[rustfmt::skip]
const CASES: &[(&str, u16, &str, &str, usize, u64)] = &[
    ("ALEXA'S.SON", 51, "checkdup", "", 0, 0x28a528a9e3fdda03),
    ("ALEXA'S.SON", 96, "checkdup", "", 0, 0xf090bff1d2e2b80e),
    ("ALEXA'S.SON", 107, "checkdup", "", 0, 0xda283e8dd718709d),
    ("ALEXA'S.SON", 227, "checkdup", "", 0, 0x6ad08f0b1239dc95),
    ("ALEXA'S.SON", 1615, "checkdup", "", 0, 0x0dd7cd8b5b20cc35),
    ("DRUMMAP.SON", 50, "checkdup", "", 0, 0xd86225624cd6924b),
    ("EXAMPLE.SON", 48, "checkdup", "", 0, 0xda0a277be74cbac5),
    ("EXAMPLE.SON", 354, "checkdup", "", 0, 0x19a972052b7e037b),
    ("N_TUPLET.SON", 98, "checkdup", "", 0, 0x5ce4202d4a1eb723),
    ("POLYPHON.SON", 37, "checkdup", "", 0, 0xc5f46558730c6d22),
    ("SAVING02.SON", 33, "checkdup", "", 0, 0xd703fb83059c069d),
    ("SAVING02.SON", 47, "checkdup", "", 0, 0x53348d8c04f511b4),
    ("SAVING02.SON", 49, "checkdup", "", 0, 0x5a8737c47b8418c9),
    ("SAVING02.SON", 56, "checkdup", "", 0, 0xc0f79194d7c9351a),
    ("SAVING02.SON", 79, "checkdup", "", 0, 0xeeeeada3b64e00e8),
    ("SAVING02.SON", 83, "checkdup", "", 0, 0x994cb2686600517f),
    ("ALEXA'S.SON", 227, "delkeep", "d_all", 0, 0x6a97eaab15dddd05),
    ("ALEXA'S.SON", 1615, "delkeep", "d_all", 0, 0x8b36becf8586590e),
    ("ALEXA'S.SON", 227, "delkeep", "d_ch", 0, 0xef5fb45c3e5c1cfa),
    ("ALEXA'S.SON", 1615, "delkeep", "d_ch", 0, 0x7ab8341185f2c247),
    ("ALEXA'S.SON", 227, "delkeep", "d_ctrl", 0, 0x05087ff07f034fca),
    ("ALEXA'S.SON", 1615, "delkeep", "d_ctrl", 0, 0xe47ad476523587b3),
    ("ALEXA'S.SON", 227, "delkeep", "d_keys", 0, 0x1a8c24d1b071c7b1),
    ("ALEXA'S.SON", 227, "delkeep", "d_keys", 4, 0xee9e37a967229037),
    ("ALEXA'S.SON", 227, "delkeep", "d_keys_out", 0, 0xd0d2dac393f5cfd1),
    ("ALEXA'S.SON", 227, "delkeep", "d_len", 0, 0x1b6e1d327d1203ad),
    ("ALEXA'S.SON", 227, "delkeep", "d_len_eq", 0, 0x90cbec7b717198ba),
    ("ALEXA'S.SON", 227, "delkeep", "d_len_out", 0, 0x48def0e9191ab3ab),
    ("ALEXA'S.SON", 227, "delkeep", "d_off8", 0, 0xd33241ed968c4d74),
    ("ALEXA'S.SON", 227, "delkeep", "d_off9", 0, 0xee2544dfefc17063),
    ("ALEXA'S.SON", 227, "delkeep", "d_pos", 0, 0x4072cf5f6bc27f32),
    ("ALEXA'S.SON", 227, "delkeep", "d_pos", 4, 0x80cecde466f9ffe4),
    ("ALEXA'S.SON", 227, "delkeep", "d_pos_eq", 0, 0x4b426ed1b21c880a),
    ("ALEXA'S.SON", 227, "delkeep", "d_pos_out", 0, 0x4dd5d6338ffc2ae4),
    ("ALEXA'S.SON", 227, "delkeep", "d_sub", 0, 0xd556337958802e95),
    ("ALEXA'S.SON", 227, "delkeep", "d_sub_out", 0, 0x37cf4db8c584655a),
    ("ALEXA'S.SON", 1615, "delkeep", "d_sub_out", 0, 0xcec4bab118807399),
    ("ALEXA'S.SON", 227, "delkeep", "d_vel", 0, 0xe306947b54d4ebc6),
    ("ALEXA'S.SON", 227, "delkeep", "d_vel_in", 0, 0xb6f64fd84c3ccab5),
    ("ALEXA'S.SON", 227, "delkeep", "t_transpose", 2, 0x11aded5687f87f04),
    ("EXAMPLE.SON", 48, "delkeep", "d_all", 0, 0x63dbb3754827a05b),
    ("EXAMPLE.SON", 354, "delkeep", "d_all", 0, 0x31477a8ea0a79a35),
    ("EXAMPLE.SON", 48, "delkeep", "d_ch", 0, 0x4f74da192242514d),
    ("EXAMPLE.SON", 354, "delkeep", "d_ch", 0, 0x7e7a7da35f8d4ae5),
    ("EXAMPLE.SON", 48, "delkeep", "d_keys", 0, 0x6cd175cb6d46f934),
    ("EXAMPLE.SON", 48, "delkeep", "d_keys", 4, 0x3d8dfb136d4e0eeb),
    ("EXAMPLE.SON", 354, "delkeep", "d_keys", 0, 0x3e21a1fac446f978),
    ("EXAMPLE.SON", 354, "delkeep", "d_keys", 4, 0x144784f6a0cd9beb),
    ("EXAMPLE.SON", 48, "delkeep", "d_keys_out", 0, 0x901c5866266b7499),
    ("EXAMPLE.SON", 354, "delkeep", "d_keys_out", 0, 0xc9aad83ac6526b51),
    ("EXAMPLE.SON", 48, "delkeep", "d_len", 0, 0x24777d7e7aa13e6e),
    ("EXAMPLE.SON", 354, "delkeep", "d_len", 0, 0x624239819c043ee2),
    ("EXAMPLE.SON", 48, "delkeep", "d_len_out", 0, 0x22dd697502407bdd),
    ("EXAMPLE.SON", 354, "delkeep", "d_len_out", 0, 0x45bc973ae227197a),
    ("EXAMPLE.SON", 48, "delkeep", "d_off9", 0, 0xa795009051074d25),
    ("EXAMPLE.SON", 354, "delkeep", "d_off9", 0, 0xfac75bb19f144232),
    ("EXAMPLE.SON", 48, "delkeep", "d_pos", 4, 0x09169f36b32b5269),
    ("EXAMPLE.SON", 354, "delkeep", "d_pos", 4, 0x790ebc49c834c0cb),
    ("EXAMPLE.SON", 48, "delkeep", "d_pos_eq", 0, 0xfe12751297ca3eb2),
    ("EXAMPLE.SON", 354, "delkeep", "d_pos_eq", 0, 0x1b19080c5bdbd65e),
    ("EXAMPLE.SON", 48, "delkeep", "d_pos_out", 0, 0xbaf6ffac1dc30442),
    ("EXAMPLE.SON", 354, "delkeep", "d_pos_out", 0, 0x5119e2b5385c3499),
    ("EXAMPLE.SON", 48, "delkeep", "d_sub", 0, 0x21a310dcc160edbe),
    ("EXAMPLE.SON", 354, "delkeep", "d_sub", 0, 0x0008e3af77acd59d),
    ("EXAMPLE.SON", 354, "delkeep", "d_vel", 0, 0x2465573f53b3f427),
    ("EXAMPLE.SON", 48, "delkeep", "d_vel_in", 0, 0xbb9428b3f5821557),
    ("EXAMPLE.SON", 354, "delkeep", "d_vel_in", 0, 0x34352d11812a9667),
    ("EXAMPLE.SON", 354, "delkeep", "t_transpose", 2, 0x7cf1dd780576b916),
    ("N_TUPLET.SON", 82, "delkeep", "d_len", 0, 0xb7d3631e02dd6c51),
    ("N_TUPLET.SON", 98, "delkeep", "d_len", 0, 0xe8f08d1ed72112a1),
    ("N_TUPLET.SON", 82, "delkeep", "d_pos", 0, 0x4064df0c15ca3562),
    ("N_TUPLET.SON", 98, "delkeep", "d_pos", 0, 0x46d74779ec882552),
    ("N_TUPLET.SON", 49, "delkeep", "d_sub", 0, 0xb99e2ca9fd43e547),
    ("N_TUPLET.SON", 65, "delkeep", "d_sub", 0, 0x6e9990c8d744f45a),
    ("N_TUPLET.SON", 81, "delkeep", "d_sub", 0, 0xc2caff3eafadb002),
    ("N_TUPLET.SON", 82, "delkeep", "d_sub", 0, 0x05b87a93e9b3e03e),
    ("N_TUPLET.SON", 97, "delkeep", "d_sub", 0, 0x4f7c8e6359a77e88),
    ("N_TUPLET.SON", 98, "delkeep", "d_sub", 0, 0x5f8fc19f9c2188b8),
    ("N_TUPLET.SON", 113, "delkeep", "d_sub", 0, 0xd2f9be615e6a5d69),
    ("N_TUPLET.SON", 49, "delkeep", "d_sub_out", 0, 0x82c20340acedcc65),
    ("N_TUPLET.SON", 65, "delkeep", "d_sub_out", 0, 0x93d4a899f408ea65),
    ("N_TUPLET.SON", 81, "delkeep", "d_sub_out", 0, 0xab54dfd3e6426386),
    ("N_TUPLET.SON", 82, "delkeep", "d_sub_out", 0, 0x17f25921f26dcb59),
    ("N_TUPLET.SON", 97, "delkeep", "d_sub_out", 0, 0xc32ac1abc8363e05),
    ("N_TUPLET.SON", 98, "delkeep", "d_sub_out", 0, 0xfbd22b00eb84a3e0),
    ("POLYPHON.SON", 37, "delkeep", "d_all", 0, 0x160310dc2b31b222),
    ("POLYPHON.SON", 37, "delkeep", "d_ch", 0, 0xb6512aedc11286ce),
    ("POLYPHON.SON", 37, "delkeep", "d_keys", 0, 0x2cde22554f6f1303),
    ("POLYPHON.SON", 37, "delkeep", "d_keys_out", 0, 0x0cdb8fccc031f58e),
    ("POLYPHON.SON", 37, "delkeep", "d_len", 0, 0x3cded57bfc1974f6),
    ("POLYPHON.SON", 37, "delkeep", "d_len_out", 0, 0xcd9a88b23f283711),
    ("POLYPHON.SON", 37, "delkeep", "d_off9", 0, 0x71fa8d56d5e59269),
    ("POLYPHON.SON", 37, "delkeep", "d_pos", 0, 0xc92f83e44779a12e),
    ("POLYPHON.SON", 37, "delkeep", "d_pos_eq", 0, 0x36b17c42c4ce113f),
    ("POLYPHON.SON", 37, "delkeep", "d_pos_out", 0, 0xa27617b6d5b61fd6),
    ("POLYPHON.SON", 37, "delkeep", "d_sub_out", 0, 0x6bcf8e635178a28c),
    ("POLYPHON.SON", 37, "delkeep", "d_vel", 0, 0x72aa44c37835f2c2),
    ("SAVING02.SON", 33, "delkeep", "d_ch", 0, 0xbbc3ed0b37a1752f),
    ("SAVING02.SON", 49, "delkeep", "d_ch", 0, 0xcf86b0452ff615bf),
    ("SAVING02.SON", 83, "delkeep", "d_ch", 0, 0x5aa6def388156cc5),
    ("SAVING02.SON", 49, "delkeep", "d_ctrl", 0, 0x6e035ccb3936a3ce),
    ("SAVING02.SON", 83, "delkeep", "d_ctrl", 0, 0x7c7980d49b882f81),
    ("SAVING02.SON", 33, "delkeep", "d_keys", 0, 0xc8116f8b72b2fcd7),
    ("SAVING02.SON", 49, "delkeep", "d_keys", 0, 0x1a213118ef458d49),
    ("SAVING02.SON", 83, "delkeep", "d_keys", 0, 0x6c32a7330f5af86f),
    ("SAVING02.SON", 33, "delkeep", "d_len", 0, 0x7069080db904df0c),
    ("SAVING02.SON", 49, "delkeep", "d_len", 0, 0x2d058a331aa647b5),
    ("SAVING02.SON", 83, "delkeep", "d_len", 0, 0xd5ddda79f8235100),
    ("SAVING02.SON", 33, "delkeep", "d_vel", 0, 0x1e9d3aabd38b2b03),
    ("SAVING02.SON", 49, "delkeep", "d_vel", 0, 0x69ffe887cee31df1),
    ("SAVING02.SON", 83, "delkeep", "d_vel", 0, 0x0a3fdb3854d8ce44),
    ("ALEXA'S.SON", 227, "transform", "d_keys", 3, 0x53b96a6223c39403),
    ("ALEXA'S.SON", 227, "transform", "t_all_ch", 0, 0x3213725a6a630403),
    ("ALEXA'S.SON", 227, "transform", "t_all_pos", 0, 0x5ce691d30b463cc1),
    ("ALEXA'S.SON", 227, "transform", "t_chan", 0, 0xb31f05c99077c9f0),
    ("ALEXA'S.SON", 227, "transform", "t_ctrl", 0, 0x842fdf069336329a),
    ("ALEXA'S.SON", 227, "transform", "t_ctrl_to_note", 0, 0xd00a3beda455aea7),
    ("ALEXA'S.SON", 227, "transform", "t_down", 0, 0xb6e369703d08efce),
    ("ALEXA'S.SON", 227, "transform", "t_len", 0, 0x4a442a41ca58a697),
    ("ALEXA'S.SON", 227, "transform", "t_len_proc", 0, 0x48ff19a05d6c912c),
    ("ALEXA'S.SON", 227, "transform", "t_map2", 0, 0x55411cb9f95b4bbd),
    ("ALEXA'S.SON", 227, "transform", "t_map2_add", 0, 0xc25d0c3a76cc36d5),
    ("ALEXA'S.SON", 227, "transform", "t_pos", 0, 0xcb779b53c80a492b),
    ("ALEXA'S.SON", 227, "transform", "t_pos", 6, 0x13995d4171f8f749),
    ("ALEXA'S.SON", 227, "transform", "t_pos_back", 0, 0xf6f01208dec2637d),
    ("ALEXA'S.SON", 214, "transform", "t_puser", 0, 0x29f4297a4c5ced2e),
    ("ALEXA'S.SON", 214, "transform", "t_puser_fix", 0, 0xbee8f4a4fa8998da),
    ("ALEXA'S.SON", 214, "transform", "t_puser_small", 0, 0x924de640a937df78),
    ("ALEXA'S.SON", 227, "transform", "t_ramp", 0, 0x4b99e55429db598f),
    ("ALEXA'S.SON", 227, "transform", "t_ramp_step", 0, 0x449c5edc6f286c93),
    ("ALEXA'S.SON", 227, "transform", "t_swap", 0, 0x133d24735f3578f8),
    ("ALEXA'S.SON", 227, "transform", "t_to_ctrl", 0, 0x4655aadbdd235044),
    ("ALEXA'S.SON", 227, "transform", "t_transpose", 0, 0x554f9b24603c0f33),
    ("ALEXA'S.SON", 227, "transform", "t_transpose", 6, 0x0e41a9ff0be415e9),
    ("ALEXA'S.SON", 227, "transform", "t_vel_big", 0, 0x6a712bc108b06a65),
    ("ALEXA'S.SON", 227, "transform", "t_vel_fix", 0, 0x3120eba507167d7f),
    ("ALEXA'S.SON", 227, "transform", "t_vel_mul", 0, 0xdc2bad2dcc61ca7c),
    ("EXAMPLE.SON", 354, "transform", "d_keys", 3, 0xc7410e819be10ea2),
    ("EXAMPLE.SON", 48, "transform", "t_all_ch", 0, 0x9c56dd51eb4ab11f),
    ("EXAMPLE.SON", 354, "transform", "t_all_ch", 0, 0xed0eabd73843e6eb),
    ("EXAMPLE.SON", 48, "transform", "t_all_pos", 0, 0x61d109f9149045ab),
    ("EXAMPLE.SON", 354, "transform", "t_all_pos", 0, 0x3d34a46a7b2e2ac7),
    ("EXAMPLE.SON", 48, "transform", "t_chan", 0, 0x47156184cc77e4e6),
    ("EXAMPLE.SON", 354, "transform", "t_chan", 0, 0xc7af321ad8dd2df8),
    ("EXAMPLE.SON", 48, "transform", "t_down", 0, 0x6bcca0b7c7b57c40),
    ("EXAMPLE.SON", 354, "transform", "t_down", 0, 0x37646b94e74f9a46),
    ("EXAMPLE.SON", 48, "transform", "t_len", 0, 0xd8c186ed71c855e3),
    ("EXAMPLE.SON", 354, "transform", "t_len", 0, 0x85de4b7a590a193d),
    ("EXAMPLE.SON", 48, "transform", "t_len_proc", 0, 0xd2486e3abdf67075),
    ("EXAMPLE.SON", 354, "transform", "t_len_proc", 0, 0x6cebaceadff39926),
    ("EXAMPLE.SON", 48, "transform", "t_map2", 0, 0x775feb226ffc5d79),
    ("EXAMPLE.SON", 354, "transform", "t_map2", 0, 0x35cc2f92fd74de95),
    ("EXAMPLE.SON", 48, "transform", "t_map2_add", 0, 0xdcf83ea1c1151a4f),
    ("EXAMPLE.SON", 354, "transform", "t_map2_add", 0, 0xf885d6f09692f621),
    ("EXAMPLE.SON", 48, "transform", "t_pos", 0, 0x1a93cd412f8f288e),
    ("EXAMPLE.SON", 354, "transform", "t_pos", 0, 0x1fad9c129051ed54),
    ("EXAMPLE.SON", 354, "transform", "t_pos", 6, 0x6c4b8549ade83173),
    ("EXAMPLE.SON", 48, "transform", "t_pos_back", 0, 0xe439ebddfe99e127),
    ("EXAMPLE.SON", 354, "transform", "t_pos_back", 0, 0xbcc93b3687aa4739),
    ("EXAMPLE.SON", 48, "transform", "t_puser", 0, 0xe63c3b951cf55865),
    ("EXAMPLE.SON", 354, "transform", "t_puser", 0, 0xb9d43a5e52d353f9),
    ("EXAMPLE.SON", 48, "transform", "t_puser_fix", 0, 0xd79ce6e681ad8fad),
    ("EXAMPLE.SON", 354, "transform", "t_puser_fix", 0, 0xfbfb3cc2a1a1777d),
    ("EXAMPLE.SON", 48, "transform", "t_puser_small", 0, 0x1a861b1b56ad5b75),
    ("EXAMPLE.SON", 354, "transform", "t_puser_small", 0, 0x94156910f9892963),
    ("EXAMPLE.SON", 48, "transform", "t_ramp", 0, 0xe407ee11bfa0c70f),
    ("EXAMPLE.SON", 354, "transform", "t_ramp", 0, 0xb39225245827c615),
    ("EXAMPLE.SON", 48, "transform", "t_ramp_step", 0, 0x53adbd661b147ce7),
    ("EXAMPLE.SON", 354, "transform", "t_ramp_step", 0, 0x2275649851ace897),
    ("EXAMPLE.SON", 48, "transform", "t_swap", 0, 0x834b2e2fd600a59a),
    ("EXAMPLE.SON", 354, "transform", "t_swap", 0, 0xb2d1c7032583a204),
    ("EXAMPLE.SON", 48, "transform", "t_to_ctrl", 0, 0x88b5f6010669b359),
    ("EXAMPLE.SON", 354, "transform", "t_to_ctrl", 0, 0xc9dced7ffa7e06d6),
    ("EXAMPLE.SON", 48, "transform", "t_transpose", 0, 0x99e0c348bbe70c89),
    ("EXAMPLE.SON", 354, "transform", "t_transpose", 0, 0x2af6e74c41a67d67),
    ("EXAMPLE.SON", 354, "transform", "t_transpose", 6, 0xa4399b8f29d14af0),
    ("EXAMPLE.SON", 48, "transform", "t_vel_big", 0, 0xf3af8fae4f27aacd),
    ("EXAMPLE.SON", 354, "transform", "t_vel_big", 0, 0xfeb3d5d9bc878a0b),
    ("EXAMPLE.SON", 48, "transform", "t_vel_fix", 0, 0x89fe3f84e87afc13),
    ("EXAMPLE.SON", 354, "transform", "t_vel_fix", 0, 0x2ee575a0948cea6f),
    ("EXAMPLE.SON", 48, "transform", "t_vel_mul", 0, 0xfdebe7c1f7bde45a),
    ("EXAMPLE.SON", 354, "transform", "t_vel_mul", 0, 0x0d409f39cd1630d4),
    ("POLYPHON.SON", 37, "transform", "t_all_ch", 0, 0x3c4b997dd59d36ac),
    ("POLYPHON.SON", 37, "transform", "t_all_pos", 0, 0x9feed74303dd91ce),
    ("POLYPHON.SON", 37, "transform", "t_chan", 0, 0x2613c8981d4c36cf),
    ("POLYPHON.SON", 37, "transform", "t_down", 0, 0xe25bc0bce414e9b9),
    ("POLYPHON.SON", 37, "transform", "t_len", 0, 0x4fcd52f0acfcd030),
    ("POLYPHON.SON", 37, "transform", "t_len_proc", 0, 0xaafa4bb6e9caacb8),
    ("POLYPHON.SON", 37, "transform", "t_pos", 0, 0x149e9d6efdfec933),
    ("POLYPHON.SON", 37, "transform", "t_pos_back", 0, 0xf64d47c7d19b7a86),
    ("POLYPHON.SON", 37, "transform", "t_ramp", 0, 0x7500bd5db27dc876),
    ("POLYPHON.SON", 37, "transform", "t_ramp_step", 0, 0xa5d7d9e005bd145e),
    ("POLYPHON.SON", 37, "transform", "t_swap", 0, 0x647f3d088cc9d28f),
    ("POLYPHON.SON", 37, "transform", "t_to_ctrl", 0, 0xc9fb53f1a353bc97),
    ("POLYPHON.SON", 37, "transform", "t_transpose", 0, 0xf843d5ceb62224b8),
    ("POLYPHON.SON", 37, "transform", "t_vel_big", 0, 0x83e45fa10666d546),
    ("POLYPHON.SON", 37, "transform", "t_vel_fix", 0, 0xfa59e33dcbcb9890),
    ("POLYPHON.SON", 37, "transform", "t_vel_mul", 0, 0xbd9f9ac02417ab6b),
    ("SAVING02.SON", 49, "transform", "t_ctrl", 0, 0x8b5a61999f76e09c),
    ("SAVING02.SON", 49, "transform", "t_ctrl_to_note", 0, 0x9673a88cb8b171d1),
    ("SAVING02.SON", 49, "transform", "t_len", 0, 0xff93e97764d13fcd),
    ("SAVING02.SON", 49, "transform", "t_pos_back", 0, 0x19743b4b3acb5f63),
    ("SAVING02.SON", 47, "transform", "t_puser", 0, 0x691d886b727d0096),
    ("SAVING02.SON", 49, "transform", "t_puser", 0, 0x5a22b425c8932e45),
    ("SAVING02.SON", 187, "transform", "t_puser", 0, 0x7affd9b251e1863b),
    ("SAVING02.SON", 47, "transform", "t_puser_fix", 0, 0xb550912286d43d44),
    ("SAVING02.SON", 49, "transform", "t_puser_fix", 0, 0x49b85c340d67b297),
    ("SAVING02.SON", 187, "transform", "t_puser_fix", 0, 0x9d070a4047df5f8d),
    ("SAVING02.SON", 47, "transform", "t_puser_small", 0, 0x43bf14515d6e728a),
    ("SAVING02.SON", 49, "transform", "t_puser_small", 0, 0x612036a470eba96d),
    ("SAVING02.SON", 187, "transform", "t_puser_small", 0, 0xaccc6c0fc5856cdb),
    ("SAVING02.SON", 49, "transform", "t_vel_mul", 0, 0x6eef2dbace70f9dc),
];

#[test]
fn event_functions_match_321() {
    let mut bad = vec![];
    for &(song, slot, f, preset, set, want) in CASES {
        let mut img = demo(song);
        if !preset.is_empty() {
            event_sets::prepare(&mut img, preset, set);
        }
        son_parser::upgrade::upgrade(&mut img);
        let state = img.track(3).unwrap().header;
        let ok = match f {
            "checkdup" => check_duplicated(&mut img, slot),
            "delkeep" => delete_keep_events(&mut img, slot, set),
            "transform" => transform(&mut img, slot, set),
            _ => unreachable!("{f}"),
        };
        assert!(ok, "{song} {slot} {f} {preset}");
        // The library leaves the screen state alone.
        assert_eq!(img.track(3).unwrap().header, state);
        if content_hash(&img) != want {
            bad.push(format!("{song} {slot} {f} {preset} {set}"));
        }
        let bytes = img.to_bytes();
        assert_eq!(SonImage::parse(&bytes).unwrap().to_bytes(), bytes);
    }
    assert!(bad.is_empty(), "differ from 3.21: {bad:?}");
}

#[test]
fn sets_round_trip() {
    let img = demo("EXAMPLE.SON");
    for i in 0..SET_COUNT {
        let s = transform_set(&img, i).unwrap();
        assert_eq!(TransformSet::from_bytes(&s.to_bytes()), s);
    }
    assert!(transform_set(&img, SET_COUNT).is_none());
}

#[test]
fn set_selection() {
    let mut img = demo("EXAMPLE.SON");
    event_sets::prepare(&mut img, "t_transpose", 4);
    // Delete with a Transform set current: set 0 is made a DELETE set.
    assert_eq!(open_set(&mut img, 4, true), Some(0));
    assert_eq!(transform_set(&img, 0).unwrap().mode, SetMode::Delete);
    // Transform with a DELETE set current: set 0 is made a Transform set.
    event_sets::prepare(&mut img, "d_keys", 3);
    assert_eq!(open_set(&mut img, 3, false), Some(0));
    assert_eq!(transform_set(&img, 0).unwrap().mode, SetMode::Transform);
    assert_eq!(open_set(&mut img, 4, false), Some(4));
}

#[test]
fn delete_and_transform_name_the_track() {
    // Only names that start with '*' are replaced.
    let mut img = demo("EXAMPLE.SON");
    let name = img.track(354).unwrap().header;
    event_sets::prepare(&mut img, "d_keys", 0);
    assert!(delete_keep_events(&mut img, 354, 0));
    assert_eq!(img.track(354).unwrap().header[0x16..0x1E], name[0x16..0x1E]);
    for slot in [354, 48] {
        img.track_mut(slot).unwrap().header[0x16..0x1E].copy_from_slice(b"*Process");
    }
    assert!(delete_keep_events(&mut img, 354, 0));
    assert_eq!(&img.track(354).unwrap().header[0x16..0x1E], b"*DeletEv");
    event_sets::prepare(&mut img, "t_transpose", 0);
    assert!(transform(&mut img, 48, 0));
    assert_eq!(&img.track(48).unwrap().header[0x16..0x1E], b"*TransEv");
}

#[test]
fn invalid_sets_leave_the_track() {
    let mut img = demo("EXAMPLE.SON");
    let before = img.to_bytes();
    let mut s = event_sets::preset("t_transpose");
    s.process = 9;
    assert!(!apply_transform_set(&mut img, 354, &s));
    let mut s = event_sets::preset("t_transpose");
    s.result_data1 = Result16::Field(-9);
    assert!(!apply_transform_set(&mut img, 354, &s));
    assert_eq!(img.to_bytes(), before);
}

#[test]
fn transcopy_matches_321() {
    // TransCOPY transpose +12 on EXAMPLE.SON slot 354 (verified vs live 3.21).
    let mut img = demo("EXAMPLE.SON");
    event_sets::prepare(&mut img, "t_transpose", 0);
    let mut s = transform_set(&img, 0).unwrap();
    s.mode = SetMode::Copy;
    store_transform_set(&mut img, 0, &s);
    son_parser::upgrade::upgrade(&mut img);
    assert!(transform(&mut img, 354, 0));
    assert_eq!(content_hash(&img), 0xea2e2a2f5874b506);
    // Undo slot holds the intermediate transformed-only track without 'U' mark.
    assert_eq!(img.param_u16(0x24), 354);
    assert_eq!(&img.track(2).unwrap().header[0x16..0x1E], b"Exercise");
    assert_eq!(img.track(2).unwrap().events.len(), 56);
    assert_eq!(
        img.track(2).unwrap().events.iter().map(|e| e.record_count()).sum::<usize>(),
        151
    );
    assert_eq!(img.track(354).unwrap().events.len(), 100);
    assert_eq!(
        img.track(354).unwrap().events.iter().map(|e| e.record_count()).sum::<usize>(),
        195
    );

    // TransCOPY Note-On -> Controller: 0x7F-deleted note-offs stay uncompacted.
    let mut img = demo("EXAMPLE.SON");
    event_sets::prepare(&mut img, "t_to_ctrl", 0);
    let mut s = transform_set(&img, 0).unwrap();
    s.mode = SetMode::Copy;
    store_transform_set(&mut img, 0, &s);
    son_parser::upgrade::upgrade(&mut img);
    assert!(transform(&mut img, 354, 0));
    assert_eq!(content_hash(&img), 0xf06f4e2f739e883d);

    // '*'-named track gets "*MERGED*" inside apply_transform_set, overwritten
    // to "*TransEv" by transform().
    let mut img = demo("EXAMPLE.SON");
    img.track_mut(354).unwrap().header[0x16..0x1E].copy_from_slice(b"*Rec    ");
    let mut s = event_sets::preset("t_transpose");
    s.mode = SetMode::Copy;
    assert!(apply_transform_set(&mut img, 354, &s));
    assert_eq!(&img.track(354).unwrap().header[0x16..0x1E], b"*MERGED*");
    store_transform_set(&mut img, 0, &s);
    assert!(transform(&mut img, 354, 0));
    assert_eq!(&img.track(354).unwrap().header[0x16..0x1E], b"*TransEv");
}

#[test]
fn random_transform_matches_321() {
    // Case A: RANDOM only (start=5, end=37, positive span) with RNG=0x45.
    let mut img = demo("EXAMPLE.SON");
    event_sets::prepare(&mut img, "t_transpose", 0);
    let mut s = transform_set(&img, 0).unwrap();
    s.op_add = false;
    s.op_random = true;
    s.start = 5;
    s.end = 37;
    store_transform_set(&mut img, 0, &s);
    son_parser::upgrade::upgrade(&mut img);
    assert!(transform_with_rng(&mut img, 354, 0, || 0x45));
    assert_eq!(content_hash(&img), 0x2b22fab4ea32aa8a);

    // Case B: RAMP + RANDOM (start=30, end=10, negative span, shared stack_0xa)
    // with RNG=0x45.
    let mut img = demo("EXAMPLE.SON");
    event_sets::prepare(&mut img, "t_transpose", 0);
    let mut s = transform_set(&img, 0).unwrap();
    s.op_add = false;
    s.op_ramp = true;
    s.op_random = true;
    s.start = 30;
    s.end = 10;
    store_transform_set(&mut img, 0, &s);
    son_parser::upgrade::upgrade(&mut img);
    assert!(transform_with_rng(&mut img, 354, 0, || 0x45));
    assert_eq!(content_hash(&img), 0xe6c576a0086c01da);

    // Default RNG path succeeds and changes notes within bounds.
    let mut img = demo("EXAMPLE.SON");
    let mut s = event_sets::preset("t_transpose");
    s.op_add = false;
    s.op_random = true;
    s.start = 1;
    s.end = 7;
    assert!(apply_transform_set(&mut img, 354, &s));
}

#[test]
fn multi_track_transform_matches_321() {
    let cases = [
        (true, true, 0x4720e427d2455022u64),
        (false, true, 0x5adca7d7c8fba08au64),
        (true, false, 0xa94e9cc658734162u64),
    ];
    for (all_channels, include_muted, want) in cases {
        let mut img = demo("ALEXA'S.SON");
        event_sets::prepare(&mut img, "t_transpose", 0);
        img.track_mut(33).unwrap().header[0] |= 1; // mute slot 33
        son_parser::upgrade::upgrade(&mut img);
        let set = transform_set(&img, 0).unwrap();
        let opts = MultiTransformOptions {
            from_pattern: 1,
            to_pattern: 2,
            all_channels,
            include_muted,
        };
        let n = transform_multi(&mut img, 32, &set, opts);
        assert!(n > 0);
        assert_eq!(content_hash(&img), want, "all_ch={all_channels} inc_muted={include_muted}");
    }
    // Unoccupied ref_slot with all_channels=false reads slot 0's header[3] (ALEXA'S = 4).
    let mut img = demo("ALEXA'S.SON");
    event_sets::prepare(&mut img, "t_transpose", 0);
    son_parser::upgrade::upgrade(&mut img);
    let set = transform_set(&img, 0).unwrap();
    let n = transform_multi(
        &mut img,
        34,
        &set,
        MultiTransformOptions {
            from_pattern: 3,
            to_pattern: 4,
            all_channels: false,
            include_muted: true,
        },
    );
    assert_eq!(n, 2);
    assert_eq!(content_hash(&img), 0xedfc25e90eeecd7f);

    // 0-event occupied '*'-named tracks in Pattern 0 are renamed to "*TransEv" (C:0x32b96).
    let mut img = demo("ALEXA'S.SON");
    event_sets::prepare(&mut img, "t_transpose", 0);
    son_parser::upgrade::upgrade(&mut img);
    let set = transform_set(&img, 0).unwrap();
    assert!(
        transform_multi(
            &mut img,
            32,
            &set,
            MultiTransformOptions {
                from_pattern: 0,
                to_pattern: 0,
                all_channels: true,
                include_muted: true,
            },
        ) >= 2
    );
    assert_eq!(&img.track(17).unwrap().header[0x16..0x1E], b"*TransEv");
    assert_eq!(&img.track(28).unwrap().header[0x16..0x1E], b"*TransEv");
    assert_eq!(content_hash(&img), 0xc4c5b2c5054b6dc3);

    // Single-track Delete that empties a '*'-named track still renames it "*DeletEv".
    let mut img = demo("EXAMPLE.SON");
    img.track_mut(354).unwrap().header[0x16..0x1E].copy_from_slice(b"*Rec    ");
    event_sets::prepare(&mut img, "d_all", 0);
    assert!(delete_keep_events(&mut img, 354, 0));
    assert!(img.track(354).unwrap().events.is_empty());
    assert_eq!(&img.track(354).unwrap().header[0x16..0x1E], b"*DeletEv");

    // Reversed pattern range processes 0 tracks.
    let mut img = demo("ALEXA'S.SON");
    let set = event_sets::preset("t_transpose");
    assert_eq!(
        transform_multi(
            &mut img,
            32,
            &set,
            MultiTransformOptions {
                from_pattern: 3,
                to_pattern: 1,
                all_channels: true,
                include_muted: true,
            }
        ),
        0
    );
}

#[test]
fn exact_duplicates_are_removed() {
    // The demo tracks have no duplicates (3.21 leaves them unchanged); an
    // exact copy of each non-note event is removed again.
    let mut img = demo("SAVING02.SON");
    for slot in [47, 49, 83] {
        let orig = img.track(slot).unwrap().events.clone();
        let t = img.track_mut(slot).unwrap();
        for e in orig.iter().filter(|e| !matches!(e.status(), 8 | 9)) {
            t.insert_event(e.clone());
        }
        assert!(img.track(slot).unwrap().events.len() > orig.len());
        assert!(delete_duplicated_events(&mut img, slot));
        assert_eq!(img.track(slot).unwrap().events, orig, "slot {slot}");
    }
}
