-- ==========================================================
-- NANDAN STUDIO - Supabase Database Schema & Realtime Setup
-- Run this script in your Supabase SQL Editor:
-- https://supabase.com/dashboard/project/ifazvnsxtfokswlowjrz/sql/new
-- ==========================================================

-- 1. Users Table
CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  is_boss BOOLEAN NOT NULL DEFAULT false,
  password TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Attendance Logs Table
CREATE TABLE IF NOT EXISTS public.attendance_logs (
  id TEXT PRIMARY KEY,
  emp_id TEXT NOT NULL,
  staff_name TEXT NOT NULL,
  date TEXT NOT NULL,
  date_formatted TEXT,
  check_in_time TEXT,
  check_in_timestamp BIGINT,
  check_out_time TEXT,
  is_checked_in BOOLEAN DEFAULT false,
  total_minutes INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_logs_emp_date
  ON public.attendance_logs (emp_id, date);

-- 3. Deliverables Table
CREATE TABLE IF NOT EXISTS public.deliverables (
  id TEXT PRIMARY KEY,
  emp_id TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  notes TEXT,
  progress INTEGER DEFAULT 0,
  completed BOOLEAN DEFAULT false,
  timestamp TEXT,
  date TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Studio Settings Table
CREATE TABLE IF NOT EXISTS public.studio_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 5. Studio Chat Messages Table (one row per message — replaces studio_chat_messages_v1 blob)
CREATE TABLE IF NOT EXISTS public.chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id TEXT NOT NULL,
  sender_name TEXT,
  sender_role TEXT,
  is_boss BOOLEAN DEFAULT false,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_created_at
  ON public.chat_messages (created_at DESC);

-- ==========================================================
-- Row Level Security (RLS) Policies
-- App uses custom user roster with Supabase anon key, so all
-- portal clients must be able to SELECT team attendance/chat
-- and INSERT/UPDATE records.
-- ==========================================================
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deliverables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

-- Users
DROP POLICY IF EXISTS "Allow public access to users" ON public.users;
CREATE POLICY "Allow public access to users"
  ON public.users FOR ALL USING (true) WITH CHECK (true);

-- Attendance Logs: Boss & team can SELECT all rows; employees can INSERT & UPDATE rows
DROP POLICY IF EXISTS "Allow public access to attendance_logs" ON public.attendance_logs;
DROP POLICY IF EXISTS "Allow read all attendance_logs" ON public.attendance_logs;
DROP POLICY IF EXISTS "Allow insert attendance_logs" ON public.attendance_logs;
DROP POLICY IF EXISTS "Allow update attendance_logs" ON public.attendance_logs;
CREATE POLICY "Allow read all attendance_logs"
  ON public.attendance_logs FOR SELECT USING (true);
CREATE POLICY "Allow insert attendance_logs"
  ON public.attendance_logs FOR INSERT WITH CHECK (true);
CREATE POLICY "Allow update attendance_logs"
  ON public.attendance_logs FOR UPDATE USING (true) WITH CHECK (true);

-- Deliverables
DROP POLICY IF EXISTS "Allow public access to deliverables" ON public.deliverables;
CREATE POLICY "Allow public access to deliverables"
  ON public.deliverables FOR ALL USING (true) WITH CHECK (true);

-- Studio Settings
DROP POLICY IF EXISTS "Allow public access to studio_settings" ON public.studio_settings;
CREATE POLICY "Allow public access to studio_settings"
  ON public.studio_settings FOR ALL USING (true) WITH CHECK (true);

-- Chat Messages: Everyone can SELECT full history and INSERT new messages
DROP POLICY IF EXISTS "Allow read all chat_messages" ON public.chat_messages;
DROP POLICY IF EXISTS "Allow insert chat_messages" ON public.chat_messages;
CREATE POLICY "Allow read all chat_messages"
  ON public.chat_messages FOR SELECT USING (true);
CREATE POLICY "Allow insert chat_messages"
  ON public.chat_messages FOR INSERT WITH CHECK (true);

-- ==========================================================
-- Enable Supabase Realtime (postgres_changes)
-- ==========================================================
ALTER TABLE public.attendance_logs REPLICA IDENTITY FULL;
ALTER TABLE public.chat_messages REPLICA IDENTITY FULL;
ALTER TABLE public.deliverables REPLICA IDENTITY FULL;
ALTER TABLE public.studio_settings REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'attendance_logs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_logs;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'deliverables'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.deliverables;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'studio_settings'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.studio_settings;
  END IF;
END $$;

-- ==========================================================
-- One-time Migration: Copy legacy studio_chat_messages_v1 JSON
-- blob from studio_settings into public.chat_messages (only if empty)
-- ==========================================================
DO $$
DECLARE
  raw_blob TEXT;
  existing_count INTEGER;
  item JSONB;
  created_ms BIGINT;
BEGIN
  SELECT COUNT(*) INTO existing_count FROM public.chat_messages;
  IF existing_count = 0 THEN
    SELECT value INTO raw_blob
    FROM public.studio_settings
    WHERE key = 'studio_chat_messages_v1'
    ORDER BY updated_at DESC NULLS LAST
    LIMIT 1;

    IF raw_blob IS NOT NULL AND left(trim(raw_blob), 1) = '[' THEN
      FOR item IN SELECT * FROM jsonb_array_elements(raw_blob::jsonb)
      LOOP
        IF coalesce(item->>'text', '') <> '' AND coalesce(item->>'senderId', '') <> '' THEN
          created_ms := NULLIF(regexp_replace(coalesce(item->>'createdAt', ''), '[^0-9]', '', 'g'), '')::BIGINT;
          INSERT INTO public.chat_messages (sender_id, sender_name, sender_role, is_boss, text, created_at)
          VALUES (
            item->>'senderId',
            coalesce(item->>'senderName', item->>'senderId'),
            coalesce(item->>'senderRole', ''),
            coalesce((item->>'isBoss')::BOOLEAN, false),
            item->>'text',
            CASE
              WHEN created_ms IS NOT NULL AND created_ms > 0 THEN to_timestamp(created_ms / 1000.0)
              ELSE NOW()
            END
          );
        END IF;
      END LOOP;
    END IF;
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Skipped legacy chat migration: %', SQLERRM;
END $$;

-- Seed initial team roster
INSERT INTO public.users (id, name, role, is_boss, password)
VALUES
  ('boss123', 'Nil Utpal', 'Creative Director & Boss', true, 'boss123'),
  ('EMP-101', 'Foyez', 'Graphic designer', false, '1234'),
  ('EMP-102', 'Alom', 'Editor-in-chief assistant', false, '1234'),
  ('EMP-103', 'Shimanto', 'Motion Animator', false, '1234'),
  ('EMP-104', 'Belal', 'Social Media Strategist & Manager', false, '1234')
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name, role = EXCLUDED.role;
