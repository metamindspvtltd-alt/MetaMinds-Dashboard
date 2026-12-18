ALTER TABLE employees ADD COLUMN registration_photo_url TEXT;
ALTER TABLE employees ADD COLUMN profile_photo_url TEXT;

UPDATE employees
SET registration_photo_url = COALESCE(registration_photo_url, photo_url),
    profile_photo_url = COALESCE(profile_photo_url, photo_url)
WHERE registration_photo_url IS NULL OR profile_photo_url IS NULL;