#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
"""Prints what a rollout contains, for deploy/host_helper.py. Used by deploy/deploy.sh.

    git log --first-parent --format='%s%x1f%b%x1e' <before>..<sha> | release-record.py <sha> <before> <kind> <rehearsal> <who>
"""
import json
import sys

MAX_CHANGES = 60


def title(entry):
    """A merge is named by its pull request's title, which GitHub puts in the body."""
    subject, _, body = entry.strip().partition('\x1f')
    first = next((line.strip() for line in body.splitlines() if line.strip()), '')
    return first if subject.startswith('Merge pull request ') and first else subject


sha, before, kind, rehearsal, who = sys.argv[1:6]
changes = [title(entry) for entry in sys.stdin.read().split('\x1e') if entry.strip()]
print(json.dumps({'sha': sha, 'previousSha': before, 'kind': kind, 'rehearsal': rehearsal, 'by': who, 'changes': changes[:MAX_CHANGES]}))
