-- Pictures of the "receive money" QR codes that people make in their own GCash app. Encrypted like GCash numbers.
ALTER TABLE borrower_profiles ADD COLUMN gcash_qr_enc text;
ALTER TABLE repayment_account ADD COLUMN gcash_qr_enc text;
