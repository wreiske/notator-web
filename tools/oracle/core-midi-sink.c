// Temporary receive-only destination for virtual-output321.cjs. No device
// enumeration, connections, MIDI sources or output calls. The legacy packet
// API preserves the MIDI 1 byte stream, including grouped clock/note data.
#include <CoreMIDI/CoreMIDI.h>
#include <inttypes.h>
#include <mach/mach_time.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>

static mach_timebase_info_data_t tb;
// Enough for all the probes in one process. The reader runs only after
// each Stop, outside the callback. No allocation or logging on the port.
enum { CAPACITY = 32768 };
static struct sample {
    uint64_t callback, stamp;
    UInt16 length;
    Byte bytes[512];
    atomic_bool ready;
} stream[CAPACITY];
static atomic_uint count;

static double ms(uint64_t t) {
    return t * (1e-6 * tb.numer / tb.denom);
}

static void receive(const MIDIPacketList *list, void *ref, void *connection) {
    const MIDIPacket *packet = &list->packet[0];
    const uint64_t now = mach_absolute_time();
    for (UInt32 j = 0; j < list->numPackets; j++) {
        unsigned index = atomic_fetch_add(&count, 1);
        if (index >= CAPACITY) return;
        struct sample *s = &stream[index];
        if (packet->length > sizeof(s->bytes)) return;
        s->callback = now;
        s->stamp = packet->timeStamp;
        s->length = packet->length;
        memcpy(s->bytes, packet->data, packet->length);
        atomic_store(&s->ready, 1);
        packet = MIDIPacketNext(packet);
    }
}

int main(int argc, char **argv) {
    if (argc != 2) return 2;
    MIDIClientRef client;
    MIDIEndpointRef sink;
    mach_timebase_info(&tb);
    CFStringRef title = CFStringCreateWithCString(NULL, argv[1], kCFStringEncodingUTF8);
    OSStatus err = MIDIClientCreate(title, NULL, NULL, &client);
    if (!err) err = MIDIDestinationCreate(client, title, receive, NULL, &sink);
    if (err) {
        fprintf(stderr, "CoreMIDI destination failed (%d)\n", err);
        return 1;
    }
    printf("ready %s\n", argv[1]);
    fflush(stdout);
    unsigned cursor = 0;
    while (getchar() == 'r') {
        unsigned end = atomic_load(&count);
        for (; cursor < end; cursor++) {
            if (cursor >= CAPACITY || !atomic_load(&stream[cursor].ready)) {
                fprintf(stderr, "Incomplete CoreMIDI recording\n");
                return 3;
            }
            const struct sample *s = &stream[cursor];
            printf("%.4f %.4f ", ms(s->callback), ms(s->stamp));
            for (UInt16 i = 0; i < s->length; i++) printf("%02x", s->bytes[i]);
            printf("\n");
        }
        puts("end");
        fflush(stdout);
    }
    MIDIEndpointDispose(sink);
    MIDIClientDispose(client);
    CFRelease(title);
    return 0;
}
