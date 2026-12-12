/* Standalone test fixture. Uses the system libltc, outside the app. */
#include <ltc.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char** argv) {
    if (argc != 9) return 1;
    int standard = atoi(argv[2]);
    int sr = atoi(argv[3]);
    int count = atoi(argv[4]);
    int nominal[] = {24, 25, 30, 30};
    if (standard < 0 || standard >= 4 || sr < 16000 || sr > 192000) return 2;
    double fps = standard == 2 ? 30000. / 1001 : nominal[standard];
    SMPTETimecode tc = {.hours = atoi(argv[5]), .mins = atoi(argv[6]),
                        .secs = atoi(argv[7]), .frame = atoi(argv[8])};
    if (!strcmp(argv[1], "write")) {
        LTCEncoder* encoder = ltc_encoder_create(sr, fps,
            standard == 0 ? LTC_TV_FILM_24 :
            standard == 1 ? LTC_TV_625_50 : LTC_TV_525_60, 0);
        if (!encoder) return 3;
        ltc_encoder_set_timecode(encoder, &tc);
        for (int n = 0; n < count; ++n) {
            ltc_encoder_encode_frame(encoder);
            ltcsnd_sample_t* audio = NULL;
            int len = ltc_encoder_get_bufferptr(encoder, &audio, 1);
            for (int i = 0; i < len; ++i) {
                int16_t s = (audio[i] - 128) * 256;
                if (fwrite(&s, 2, 1, stdout) != 1) return 4;
            }
            ltc_encoder_inc_timecode(encoder);
        }
        ltc_encoder_free(encoder);
    } else {
        LTCDecoder* decoder = ltc_decoder_create(sr / fps, 32);
        if (!decoder) return 5;
        int16_t buf[1024];
        int64_t pos = 0;
        size_t n;
        while ((n = fread(buf, 2, 1024, stdin)) > 0) {
            ltc_decoder_write_s16(decoder, buf, n, pos);
            pos += n;
            LTCFrameExt block;
            while (ltc_decoder_read(decoder, &block)) {
                ltc_frame_to_time(&tc, &block.ltc, 0);
                printf("%d %d %d %d %d\n", tc.hours, tc.mins, tc.secs, tc.frame, block.ltc.dfbit);
            }
        }
        ltc_decoder_free(decoder);
    }
    return 0;
}
