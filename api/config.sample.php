<?php
// Copy this file to config.php on the hosting server and fill in the real
// database credentials. Never commit config.php to the repository.
return [
    'dsn' => 'mysql:host=HOST;port=3306;dbname=DBNAME;charset=utf8mb4',
    'user' => 'DBUSER',
    'pass' => 'DBPASS',
    'allowed_origins' => [
        'https://h3rnys.github.io',
        'https://pinguiriders.totalh.net',
        'http://pinguiriders.totalh.net',
        'http://localhost:4173',
        'http://127.0.0.1:4173',
    ],
    'seed_file' => __DIR__ . '/seed.json',
    'debug' => false,
];
