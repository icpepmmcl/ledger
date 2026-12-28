# Security

The ledger holds an organization's financial records, so please report problems privately.

## Reporting a problem

Message [ICpEP-MMCL on Facebook](https://www.facebook.com/icpepmmcl) and say that it is about the security of the ledger. Do not open a public issue, and do not include passwords, keys or personal details.

Please describe what you did, what happened, and what you expected. Do not view, change or keep records that are not yours while testing. To try things safely, run the app on your own computer: it uses fake records.

## How the ledger is protected

- Visitors only receive the view-only public ledger. Everything else requires an officer login, and public sign-up is turned off.
- The app cannot read or write the record tables directly. Every change goes through database functions that check the officer's position.
- Changes and voids need a reason and stay in the history.
- The published page only runs its own code and only contacts its own database.
