"""Tests never use the network. This one switch is on by default, so it is turned off here."""

import os

os.environ.setdefault("VAYU_PICTURES", "false")
