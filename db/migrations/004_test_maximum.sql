-- Raise the starting test limit from 50 to 100 pesos, unless the administrator already changed it.
UPDATE loan_products SET max_amount = 100 WHERE name = 'Standard loan (testing)' AND max_amount = 50;
