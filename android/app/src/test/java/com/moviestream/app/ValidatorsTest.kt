package com.moviestream.app

import com.moviestream.app.util.Validators
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ValidatorsTest {

    @Test
    fun normaliseUgPhone_acceptsStandardUgandaFormats() {
        assertEquals("+256772123456", Validators.normaliseUgPhone("0772 123 456"))
        assertEquals("+256701987654", Validators.normaliseUgPhone("+256 701 987 654"))
        assertEquals("+256752111222", Validators.normaliseUgPhone("256752111222"))
        assertEquals("+256782333444", Validators.normaliseUgPhone("782333444"))
    }

    @Test
    fun normaliseUgPhone_rejectsInvalidNumbers() {
        assertNull(Validators.normaliseUgPhone(""))
        assertNull(Validators.normaliseUgPhone("0712345"))
        assertNull(Validators.normaliseUgPhone("0414123456")) // landline prefix
        assertNull(Validators.normaliseUgPhone("+15551234567"))
    }

    @Test
    fun isValidEmail_validatesCorrectly() {
        assertTrue(Validators.isValidEmail("viewer@movieroom.ug"))
        assertTrue(Validators.isValidEmail("alex.dafaria+test@example.com"))
        assertFalse(Validators.isValidEmail("not-an-email"))
        assertFalse(Validators.isValidEmail("missing@domain"))
    }

    @Test
    fun resolveAbsoluteUrl_handlesRelativeAndAbsoluteUrls() {
        assertEquals(
            "https://movie-room-2.vercel.app/api/download?ticket=abc",
            Validators.resolveAbsoluteUrl("/api/download?ticket=abc", "https://movie-room-2.vercel.app/")
        )
        assertEquals(
            "https://cdn.example.com/movie.m3u8",
            Validators.resolveAbsoluteUrl("https://cdn.example.com/movie.m3u8", "https://movie-room-2.vercel.app/")
        )
        assertEquals(
            "file:///storage/emulated/0/movie.mp4",
            Validators.resolveAbsoluteUrl("file:///storage/emulated/0/movie.mp4", "https://movie-room-2.vercel.app/")
        )
        assertNull(Validators.resolveAbsoluteUrl("   ", "https://movie-room-2.vercel.app/"))
    }

    @Test
    fun formatters_produceExpectedDisplayStrings() {
        assertEquals("UGX 12,000", Validators.formatUgx(12000))
        assertEquals("02:00", Validators.formatTimeMs(120_000L))
        assertEquals("1:05:09", Validators.formatTimeMs(3_909_000L))
        assertEquals("1.50 GB", Validators.formatBytes(1_610_612_736L))
        assertEquals("45.0 MB", Validators.formatBytes(47_185_920L))
    }
}
