from video.captions import build_ass, build_srt, chunk_words, word_timings


def test_word_timings_cover_the_line_exactly():
    w = word_timings("Lead with the result", 2.0, 2.0)
    assert w[0].start == 2.0
    assert abs(w[-1].end - 4.0) < 1e-9
    assert all(a.end <= b.start + 1e-9 for a, b in zip(w, w[1:]))


def test_chunks_respect_word_and_char_limits():
    w = word_timings("one two three four five six seven eight nine ten", 0, 5)
    chunks = chunk_words(w, max_words=5, max_chars=28)
    assert [len(c) for c in chunks] == [5, 5]
    chunks = chunk_words(w, max_words=5, max_chars=12)
    assert all(len(" ".join(x.text for x in c)) <= 12 or len(c) == 1 for c in chunks)


def test_ass_and_srt_output():
    w = word_timings("Result first", 0, 1.5)
    chunks = chunk_words(w, 5, 28)
    ass = build_ass(chunks, [(0, 1.5, "HOOK {x}", "center")])
    assert "Style: Caption" in ass and "\\k" in ass
    assert "{x}" not in ass  # override braces in user text are neutralised
    assert "-->" in build_srt(chunks)
