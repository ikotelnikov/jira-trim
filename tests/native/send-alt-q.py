"""Send the approved shortcut only inside the private native-test display."""
import ctypes as C
import ctypes.util
import os

if os.environ.get('JIRA_TRIM_NATIVE_TEST') != '1' or not os.environ.get('DISPLAY'):
    raise RuntimeError('Run through the isolated Jira Trim native test')
x = C.CDLL(ctypes.util.find_library('X11'))
t = C.CDLL(ctypes.util.find_library('Xtst'))
x.XOpenDisplay.argtypes = [C.c_char_p]
x.XOpenDisplay.restype = C.c_void_p
x.XKeysymToKeycode.argtypes = [C.c_void_p, C.c_ulong]
x.XKeysymToKeycode.restype = C.c_uint
x.XFlush.argtypes = [C.c_void_p]
x.XCloseDisplay.argtypes = [C.c_void_p]
t.XTestFakeKeyEvent.argtypes = [C.c_void_p, C.c_uint, C.c_int, C.c_ulong]
display = x.XOpenDisplay(None)
if not display:
    raise RuntimeError('Private X display is unavailable')
alt = x.XKeysymToKeycode(display, 0xffe9)
q = x.XKeysymToKeycode(display, 0x71)
try:
    for key, pressed in [(alt, 1), (q, 1), (q, 0), (alt, 0)]:
        if not t.XTestFakeKeyEvent(display, key, pressed, 0):
            raise RuntimeError('Native key injection failed')
    x.XFlush(display)
finally:
    t.XTestFakeKeyEvent(display, q, 0, 0)
    t.XTestFakeKeyEvent(display, alt, 0, 0)
    x.XFlush(display)
    x.XCloseDisplay(display)
