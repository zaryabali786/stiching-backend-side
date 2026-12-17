-- Sign-up can never choose a role. Re-applies the safe sign-up trigger from 0002 so a database that was built from one of the older
-- standalone schema files (which copied "role" from the sign-up metadata) is fixed too. Safe to run more than once; changes no data.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  v_requested TEXT := NEW.raw_user_meta_data->>'requested_role';
BEGIN
  IF v_requested IS NULL OR v_requested NOT IN ('partner_staff', 'admin') THEN
    v_requested := NULL;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, role, requested_role, phone, country, city, address)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    'customer',
    v_requested,
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    COALESCE(NEW.raw_user_meta_data->>'country', ''),
    COALESCE(NEW.raw_user_meta_data->>'city', ''),
    COALESCE(NEW.raw_user_meta_data->>'address', '')
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- To check the live database, run:  SELECT prosrc FROM pg_proc WHERE proname = 'handle_new_user';
-- It must contain 'customer' as a fixed value and must not read the role from raw_user_meta_data.
