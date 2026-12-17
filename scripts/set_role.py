"""Set Firebase custom role claim (`ADMIN`, `OPERATOR`, `VIEWER`) for a user email."""

import sys

import firebase_admin
from firebase_admin import auth as fb_auth


def main() -> None:
    if len(sys.argv) != 3:
        print("Usage: python scripts/set_role.py <email> <ADMIN|OPERATOR|VIEWER>")
        sys.exit(1)

    email = sys.argv[1]
    role = sys.argv[2].upper()
    if role not in {"ADMIN", "OPERATOR", "VIEWER"}:
        print("Role must be ADMIN, OPERATOR, or VIEWER")
        sys.exit(1)

    if not firebase_admin._apps:
        firebase_admin.initialize_app()

    user = fb_auth.get_user_by_email(email)
    fb_auth.set_custom_user_claims(user.uid, {"role": role})
    print(f"Set role={role} on {email} (uid={user.uid})")


if __name__ == "__main__":
    main()
