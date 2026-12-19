<?php
declare(strict_types=1);

ini_set('serialize_precision', '-1');
ini_set('precision', '14');

const PR_SESSION_DAYS = 60;
const PR_DB_VERSION = 1;

function pr_config(): array
{
    static $config = null;
    if ($config !== null) {
        return $config;
    }
    $file = __DIR__ . '/config.php';
    $config = is_file($file) ? require $file : [];
    $config['dsn'] = getenv('PINGUI_DB_DSN') ?: ($config['dsn'] ?? '');
    $config['user'] = getenv('PINGUI_DB_USER') ?: ($config['user'] ?? null);
    $config['pass'] = getenv('PINGUI_DB_PASS') ?: ($config['pass'] ?? null);
    $config['allowed_origins'] = $config['allowed_origins'] ?? [];
    $config['seed_file'] = $config['seed_file'] ?? (__DIR__ . '/seed.json');
    $config['debug'] = (bool) ($config['debug'] ?? false);
    if (!$config['dsn']) {
        throw new RuntimeException('Falta configurar la base de datos.');
    }
    return $config;
}

function pr_pdo(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $config = pr_config();
    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ];
    if (strpos($config['dsn'], 'mysql:') === 0) {
        $options[PDO::ATTR_EMULATE_PREPARES] = false;
        $options[PDO::MYSQL_ATTR_INIT_COMMAND] = "SET NAMES utf8mb4";
    }
    $pdo = new PDO($config['dsn'], $config['user'], $config['pass'], $options);
    pr_init_schema($pdo);
    return $pdo;
}

function pr_init_schema(PDO $pdo): void
{
    $statements = [
        "CREATE TABLE IF NOT EXISTS pr_users (
            id VARCHAR(64) PRIMARY KEY,
            role VARCHAR(20) NOT NULL,
            status VARCHAR(20) NOT NULL,
            email VARCHAR(190) NOT NULL UNIQUE,
            username VARCHAR(190) NOT NULL UNIQUE,
            password_hash VARCHAR(255) NOT NULL,
            password_fallback VARCHAR(255) NULL,
            data LONGTEXT NOT NULL,
            created_at VARCHAR(32) NOT NULL
        )",
        "CREATE TABLE IF NOT EXISTS pr_sessions (
            token VARCHAR(128) PRIMARY KEY,
            user_id VARCHAR(64) NOT NULL,
            created_at VARCHAR(32) NOT NULL,
            last_seen VARCHAR(32) NOT NULL
        )",
        "CREATE TABLE IF NOT EXISTS pr_rides (
            id VARCHAR(64) PRIMARY KEY,
            client_id VARCHAR(64) NOT NULL,
            driver_id VARCHAR(64) NULL,
            status VARCHAR(24) NOT NULL,
            data LONGTEXT NOT NULL,
            created_at VARCHAR(32) NOT NULL
        )",
        "CREATE TABLE IF NOT EXISTS pr_settings (
            k VARCHAR(64) PRIMARY KEY,
            data LONGTEXT NOT NULL
        )",
        "CREATE TABLE IF NOT EXISTS pr_payment_methods (
            id VARCHAR(64) PRIMARY KEY,
            enabled INTEGER NOT NULL,
            data LONGTEXT NOT NULL
        )",
        "CREATE TABLE IF NOT EXISTS pr_notifications (
            id VARCHAR(64) PRIMARY KEY,
            user_id VARCHAR(64) NULL,
            title VARCHAR(190) NOT NULL,
            body TEXT NOT NULL,
            kind VARCHAR(32) NOT NULL,
            created_by VARCHAR(64) NULL,
            created_at VARCHAR(32) NOT NULL,
            data LONGTEXT NOT NULL
        )",
        "CREATE TABLE IF NOT EXISTS pr_notification_reads (
            notification_id VARCHAR(64) NOT NULL,
            user_id VARCHAR(64) NOT NULL,
            read_at VARCHAR(32) NOT NULL,
            PRIMARY KEY (notification_id, user_id)
        )",
        "CREATE TABLE IF NOT EXISTS pr_devices (
            id VARCHAR(64) PRIMARY KEY,
            user_id VARCHAR(64) NOT NULL,
            platform VARCHAR(24) NOT NULL,
            token VARCHAR(255) NOT NULL,
            last_seen VARCHAR(32) NOT NULL
        )",
    ];
    foreach ($statements as $sql) {
        $pdo->exec($sql);
    }
    pr_seed_if_empty($pdo);
}

function pr_default_settings(): array
{
    $carPricing = [
        'baseFare' => 35,
        'perKm' => 9.5,
        'perMin' => 2.2,
        'minFare' => 55,
        'deliveryBase' => 45,
        'deliveryPerKm' => 7,
        'deliveryMin' => 55,
    ];
    $motoPricing = [
        'baseFare' => 20,
        'perKm' => 5.5,
        'perMin' => 1.3,
        'minFare' => 30,
        'deliveryBase' => 25,
        'deliveryPerKm' => 4,
        'deliveryMin' => 30,
    ];
    return [
        'pricing' => array_merge($carPricing, [
            'currency' => 'USD',
            'locale' => 'es-VE',
            'exchangeCurrency' => 'VES',
            'exchangeRate' => 0.0,
            'serviceFeePct' => 8,
            'avgSpeedKmh' => 26,
            'roadFactor' => 1.22,
            'vehicles' => [
                'car' => $carPricing,
                'moto' => $motoPricing,
            ],
        ]),
        'company' => [
            'name' => 'PinguiRiders',
            'tagline' => 'Movilidad y delivery con alma de pingüino',
            'email' => 'soporte@pinguiriders.app',
            'phone' => '+52 55 1234 5678',
            'whatsapp' => '+52 55 1234 5678',
            'city' => 'Ciudad de México, México',
            'center' => ['lat' => 19.4326, 'lng' => -99.1332],
            'supportHours' => 'Lun a dom, 7:00 a 23:00',
        ],
        'updatedAt' => gmdate('c'),
    ];
}

function pr_seed_if_empty(PDO $pdo): void
{
    $count = (int) $pdo->query('SELECT COUNT(*) FROM pr_users')->fetchColumn();
    if ($count > 0) {
        return;
    }
    $file = pr_config()['seed_file'];
    if (!is_file($file)) {
        throw new RuntimeException('Falta el archivo de datos iniciales.');
    }
    $seed = json_decode((string) file_get_contents($file), true);
    if (!is_array($seed) || empty($seed['users'])) {
        throw new RuntimeException('El archivo de datos iniciales no es válido.');
    }
    $pdo->beginTransaction();
    try {
        foreach ($seed['users'] as $user) {
            pr_save_user($pdo, $user);
        }
        foreach ($seed['rides'] as $ride) {
            pr_save_ride($pdo, $ride);
        }
        pr_save_settings($pdo, $seed['settings'] ?? pr_default_settings());
        foreach ($seed['paymentMethods'] ?? [] as $method) {
            pr_save_payment_method($pdo, $method);
        }
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

function pr_json(mixed $value): string
{
    return json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) ?: '{}';
}

function pr_decode(?string $value): array
{
    $decoded = json_decode((string) $value, true);
    return is_array($decoded) ? $decoded : [];
}

function pr_save_user(PDO $pdo, array $user): void
{
    $data = $user;
    $hash = (string) ($data['passwordHash'] ?? '');
    $fallback = (string) ($data['passwordHashFallback'] ?? '');
    unset($data['passwordHash'], $data['passwordHashFallback']);
    $stmt = $pdo->prepare('REPLACE INTO pr_users (id, role, status, email, username, password_hash, password_fallback, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $stmt->execute([
        (string) ($user['id'] ?? ''),
        (string) ($user['role'] ?? 'client'),
        (string) ($user['status'] ?? 'active'),
        (string) ($user['email'] ?? ''),
        (string) ($user['username'] ?? ''),
        $hash,
        $fallback,
        pr_json($data),
        (string) ($user['createdAt'] ?? gmdate('c')),
    ]);
}

function pr_save_ride(PDO $pdo, array $ride): void
{
    $stmt = $pdo->prepare('REPLACE INTO pr_rides (id, client_id, driver_id, status, data, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    $stmt->execute([
        (string) ($ride['id'] ?? ''),
        (string) ($ride['clientId'] ?? ''),
        $ride['driverId'] ? (string) $ride['driverId'] : null,
        (string) ($ride['status'] ?? 'searching'),
        pr_json($ride),
        (string) ($ride['createdAt'] ?? gmdate('c')),
    ]);
}

function pr_save_settings(PDO $pdo, array $settings): void
{
    $stmt = $pdo->prepare('REPLACE INTO pr_settings (k, data) VALUES (?, ?)');
    $stmt->execute(['main', pr_json($settings)]);
}

function pr_save_payment_method(PDO $pdo, array $method): void
{
    $stmt = $pdo->prepare('REPLACE INTO pr_payment_methods (id, enabled, data) VALUES (?, ?, ?)');
    $stmt->execute([
        (string) ($method['id'] ?? ''),
        !empty($method['enabled']) ? 1 : 0,
        pr_json($method),
    ]);
}

function pr_delete_payment_method(PDO $pdo, string $id): void
{
    $stmt = $pdo->prepare('DELETE FROM pr_payment_methods WHERE id = ?');
    $stmt->execute([$id]);
}

function pr_load_db(): array
{
    $pdo = pr_pdo();
    $users = [];
    foreach ($pdo->query('SELECT * FROM pr_users ORDER BY created_at ASC') as $row) {
        $user = pr_decode($row['data']);
        $user['id'] = $row['id'];
        $user['role'] = $row['role'];
        $user['status'] = $row['status'];
        $user['email'] = $row['email'];
        $user['username'] = $row['username'];
        $user['createdAt'] = $row['created_at'];
        $user['passwordHash'] = $row['password_hash'];
        if ($row['password_fallback']) {
            $user['passwordHashFallback'] = $row['password_fallback'];
        }
        $users[] = $user;
    }
    $rides = [];
    foreach ($pdo->query('SELECT * FROM pr_rides ORDER BY created_at DESC') as $row) {
        $ride = pr_decode($row['data']);
        $ride['id'] = $row['id'];
        $ride['clientId'] = $row['client_id'];
        $ride['driverId'] = $row['driver_id'];
        $ride['status'] = $row['status'];
        $ride['createdAt'] = $row['created_at'];
        $rides[] = $ride;
    }
    $settings = pr_default_settings();
    $stmt = $pdo->prepare('SELECT data FROM pr_settings WHERE k = ?');
    $stmt->execute(['main']);
    $raw = $stmt->fetchColumn();
    if ($raw) {
        $saved = pr_decode((string) $raw);
        $savedPricing = is_array($saved['pricing'] ?? null) ? $saved['pricing'] : [];
        $settings = array_replace_recursive($settings, $saved);
        if (!array_key_exists('vehicles', $savedPricing)) {
            $defaults = pr_default_settings()['pricing'];
            $carPricing = [];
            foreach (['baseFare', 'perKm', 'perMin', 'minFare', 'deliveryBase', 'deliveryPerKm', 'deliveryMin'] as $key) {
                $carPricing[$key] = $settings['pricing'][$key] ?? $defaults[$key];
            }
            $settings['pricing']['vehicles'] = [
                'car' => $carPricing,
                'moto' => $defaults['vehicles']['moto'],
            ];
        }
        if (!is_array($settings['pricing']['vehicles'] ?? null)) {
            $settings['pricing']['vehicles'] = pr_default_settings()['pricing']['vehicles'];
        }
        if (is_array($settings['pricing']['vehicles']['car'] ?? null)) {
            foreach (['baseFare', 'perKm', 'perMin', 'minFare', 'deliveryBase', 'deliveryPerKm', 'deliveryMin'] as $key) {
                if (array_key_exists($key, $settings['pricing']['vehicles']['car'])) {
                    $settings['pricing'][$key] = $settings['pricing']['vehicles']['car'][$key];
                }
            }
        }
    }
    $methods = [];
    foreach ($pdo->query('SELECT * FROM pr_payment_methods') as $row) {
        $method = pr_decode($row['data']);
        $method['id'] = $row['id'];
        $method['enabled'] = (bool) $row['enabled'];
        $methods[] = $method;
    }
    usort($methods, static function ($a, $b) {
        return strcmp((string) ($a['createdAt'] ?? ''), (string) ($b['createdAt'] ?? ''));
    });
    return [
        'meta' => ['version' => PR_DB_VERSION, 'updatedAt' => gmdate('c')],
        'settings' => $settings,
        'users' => $users,
        'rides' => $rides,
        'paymentMethods' => $methods,
    ];
}

function pr_find_user(array $db, ?string $id): ?array
{
    if (!$id) {
        return null;
    }
    foreach ($db['users'] as $user) {
        if (($user['id'] ?? '') === $id) {
            return $user;
        }
    }
    return null;
}

function pr_find_ride(array $db, ?string $id): ?array
{
    if (!$id) {
        return null;
    }
    foreach ($db['rides'] as $ride) {
        if (($ride['id'] ?? '') === $id) {
            return $ride;
        }
    }
    return null;
}

function pr_user_by_email(array $db, string $email, ?string $exceptId = null): ?array
{
    $email = mb_strtolower(trim($email));
    foreach ($db['users'] as $user) {
        if ($exceptId && ($user['id'] ?? '') === $exceptId) {
            continue;
        }
        if (mb_strtolower((string) ($user['email'] ?? '')) === $email) {
            return $user;
        }
    }
    return null;
}

function pr_user_by_username(array $db, string $username, ?string $exceptId = null): ?array
{
    $username = mb_strtolower(trim($username));
    foreach ($db['users'] as $user) {
        if ($exceptId && ($user['id'] ?? '') === $exceptId) {
            continue;
        }
        if (mb_strtolower((string) ($user['username'] ?? '')) === $username) {
            return $user;
        }
    }
    return null;
}

function pr_make_username(array $db, string $email): string
{
    $base = preg_replace('/[^a-z0-9._-]/', '', mb_strtolower(strtok($email, '@') ?: 'usuario')) ?: 'usuario';
    $candidate = $base;
    $n = 1;
    while (pr_user_by_username($db, $candidate)) {
        $candidate = $base . $n;
        $n++;
    }
    return $candidate;
}

function pr_uid(string $prefix): string
{
    return $prefix . '_' . bin2hex(random_bytes(8));
}

function pr_round2($value): float
{
    return round((float) $value + 1.0E-9, 2);
}

function pr_haversine_km(?array $a, ?array $b): ?float
{
    if (!$a || !$b || !is_numeric($a['lat'] ?? null) || !is_numeric($b['lat'] ?? null)) {
        return null;
    }
    $r = 6371;
    $dLat = (((float) $b['lat'] - (float) $a['lat']) * M_PI) / 180;
    $dLng = (((float) $b['lng'] - (float) $a['lng']) * M_PI) / 180;
    $lat1 = ((float) $a['lat'] * M_PI) / 180;
    $lat2 = ((float) $b['lat'] * M_PI) / 180;
    $h = sin($dLat / 2) ** 2 + cos($lat1) * cos($lat2) * sin($dLng / 2) ** 2;
    return pr_round2(2 * $r * asin(sqrt($h)));
}

function pr_vehicle_type($value): string
{
    return strtolower(trim((string) $value)) === 'moto' ? 'moto' : 'car';
}

function pr_vehicle_pricing(array $pricing, ?string $vehicleType = 'car'): array
{
    $key = pr_vehicle_type($vehicleType);
    $defaults = pr_default_settings()['pricing'];
    $p = array_merge($defaults, $pricing);
    $vehicles = is_array($pricing['vehicles'] ?? null) ? $pricing['vehicles'] : [];
    $rates = null;
    if (is_array($vehicles[$key] ?? null)) {
        $rates = $vehicles[$key];
    } elseif ($key !== 'car' && is_array($vehicles['car'] ?? null)) {
        $rates = $vehicles['car'];
    }
    if ($rates) {
        $p = array_merge($p, $rates);
    }
    return $p;
}

function pr_compute_quote(array $pricing, string $type, $distanceKm, $durationMin, string $vehicleType = 'car'): array
{
    $normalizedVehicleType = pr_vehicle_type($vehicleType);
    $p = pr_vehicle_pricing($pricing, $normalizedVehicleType);
    $distance = max(0, (float) $distanceKm);
    $duration = max(0, (float) $durationMin);
    $isDelivery = $type === 'delivery';
    $base = $isDelivery ? $p['deliveryBase'] : $p['baseFare'];
    $distanceCharge = $distance * ($isDelivery ? $p['deliveryPerKm'] : $p['perKm']);
    $timeCharge = $isDelivery ? 0 : $duration * $p['perMin'];
    $rawSubtotal = pr_round2($base + $distanceCharge + $timeCharge);
    $minFare = $isDelivery ? $p['deliveryMin'] : $p['minFare'];
    $subtotal = pr_round2(max($rawSubtotal, $minFare));
    $serviceFee = pr_round2(($subtotal * $p['serviceFeePct']) / 100);
    $total = pr_round2($subtotal + $serviceFee);
    return [
        'currency' => $p['currency'],
        'exchangeCurrency' => $p['exchangeCurrency'] ?? 'VES',
        'exchangeRate' => (float) ($p['exchangeRate'] ?? 0),
        'type' => $isDelivery ? 'delivery' : 'ride',
        'vehicleType' => $normalizedVehicleType,
        'base' => pr_round2($base),
        'distanceKm' => pr_round2($distance),
        'durationMin' => (int) round($duration),
        'distance' => pr_round2($distanceCharge),
        'time' => pr_round2($timeCharge),
        'subtotal' => $subtotal,
        'minimumApplied' => $rawSubtotal < $minFare,
        'minimumFare' => $minFare,
        'serviceFeePct' => $p['serviceFeePct'],
        'serviceFee' => $serviceFee,
        'total' => $total,
        'driverEarnings' => pr_round2($total - $serviceFee),
    ];
}

function pr_active_ride_for_driver(array $db, string $driverId, ?string $exceptRideId = null): ?array
{
    foreach ($db['rides'] as $ride) {
        if ($exceptRideId && ($ride['id'] ?? '') === $exceptRideId) {
            continue;
        }
        if (($ride['driverId'] ?? null) === $driverId && in_array($ride['status'] ?? '', ['assigned', 'in_progress'], true)) {
            return $ride;
        }
    }
    return null;
}

function pr_active_ride_for_client(array $db, string $clientId): ?array
{
    foreach ($db['rides'] as $ride) {
        if (($ride['clientId'] ?? '') === $clientId && in_array($ride['status'] ?? '', ['searching', 'assigned', 'in_progress'], true)) {
            return $ride;
        }
    }
    return null;
}

function pr_eligible_drivers(array $db, ?array $pickup, array $excludeIds = [], ?string $excludeRideId = null, string $vehicleType = 'car'): array
{
    if (!$pickup || !is_numeric($pickup['lat'] ?? null) || !is_numeric($pickup['lng'] ?? null)) {
        return [];
    }
    $wantedVehicleType = pr_vehicle_type($vehicleType);
    $result = [];
    foreach ($db['users'] as $user) {
        if (($user['role'] ?? '') !== 'driver' || ($user['status'] ?? '') !== 'active') {
            continue;
        }
        if (empty($user['driver']) || ($user['driver']['available'] ?? true) === false) {
            continue;
        }
        if (pr_vehicle_type($user['driver']['vehicle']['type'] ?? 'car') !== $wantedVehicleType) {
            continue;
        }
        if (in_array($user['id'] ?? '', $excludeIds, true)) {
            continue;
        }
        if (!is_numeric($user['location']['lat'] ?? null) || !is_numeric($user['location']['lng'] ?? null)) {
            continue;
        }
        if (pr_active_ride_for_driver($db, (string) $user['id'], $excludeRideId)) {
            continue;
        }
        $distance = pr_haversine_km($pickup, $user['location']);
        if ($distance === null) {
            continue;
        }
        $user['distanceToPickupKm'] = $distance;
        $result[] = $user;
    }
    usort($result, static function ($a, $b) {
        return ($a['distanceToPickupKm'] ?? 0) <=> ($b['distanceToPickupKm'] ?? 0);
    });
    return $result;
}

function pr_release_driver(array &$db, array $ride): void
{
    $driverId = $ride['driverId'] ?? null;
    if (!$driverId) {
        return;
    }
    foreach ($db['users'] as &$driver) {
        if (($driver['id'] ?? '') !== $driverId || empty($driver['driver'])) {
            continue;
        }
        $hasOther = false;
        foreach ($db['rides'] as $other) {
            if (($other['id'] ?? '') === ($ride['id'] ?? '')) {
                continue;
            }
            if (($other['driverId'] ?? null) === $driverId && in_array($other['status'] ?? '', ['assigned', 'in_progress'], true)) {
                $hasOther = true;
                break;
            }
        }
        if (!$hasOther) {
            $driver['driver']['available'] = true;
        }
    }
    unset($driver);
}

function pr_assign_nearest(array &$db, array &$ride, array $excludeIds = []): ?array
{
    $excluded = array_values(array_unique(array_merge($excludeIds, $ride['declinedBy'] ?? [])));
    $candidates = pr_eligible_drivers($db, $ride['pickup'] ?? null, $excluded, $ride['id'] ?? null, pr_vehicle_type($ride['vehicleType'] ?? 'car'));
    if (!$candidates) {
        $ride['status'] = 'searching';
        $ride['driverId'] = null;
        $ride['assignment'] = null;
        return null;
    }
    $chosen = $candidates[0];
    $ride['driverId'] = $chosen['id'];
    $ride['status'] = 'assigned';
    $ride['assignedAt'] = gmdate('c');
    $ride['assignment'] = [
        'distanceToPickupKm' => $chosen['distanceToPickupKm'],
        'assignedAt' => $ride['assignedAt'],
        'automatic' => true,
    ];
    foreach ($db['users'] as &$user) {
        if (($user['id'] ?? '') === $chosen['id']) {
            $user['driver']['available'] = false;
            break;
        }
    }
    unset($user);
    return $chosen;
}

function pr_driver_rating(array $db, ?string $driverId): float
{
    $ratings = [];
    foreach ($db['rides'] as $ride) {
        if (($ride['driverId'] ?? null) === $driverId && !empty($ride['rating']['stars'])) {
            $ratings[] = (float) $ride['rating']['stars'];
        }
    }
    if ($ratings) {
        return pr_round2(array_sum($ratings) / count($ratings));
    }
    $driver = pr_find_user($db, $driverId);
    return (float) ($driver['driver']['baseRating'] ?? 5);
}

function pr_public_user(?array $user, ?array $viewer = null, bool $allowDriverPaymentMethods = false): ?array
{
    if (!$user) {
        return null;
    }
    $copy = $user;
    unset($copy['passwordHash'], $copy['passwordHashFallback']);
    $isSelf = $viewer && ($viewer['id'] ?? '') === ($copy['id'] ?? '');
    $isStaff = $viewer && in_array($viewer['role'] ?? '', ['admin', 'moderator', 'support'], true);
    if (!$viewer) {
        $copy = array_intersect_key($copy, array_flip(['id', 'role', 'name', 'driver', 'location', 'status']));
        if (!empty($copy['driver'])) {
            $copy['driver'] = array_intersect_key($copy['driver'], array_flip(['vehicle', 'zone', 'available', 'baseRating', 'approvedAt']));
        }
        return $copy;
    }
    if (!empty($copy['driver']) && is_array($copy['driver']) && !$isSelf && !$isStaff && !$allowDriverPaymentMethods) {
        unset($copy['driver']['paymentMethods']);
    }
    if (!$isSelf && !$isStaff) {
        unset($copy['email']);
    }
    return $copy;
}

function pr_driver_payment_methods(?array $user): array
{
    $methods = $user['driver']['paymentMethods'] ?? [];
    if (!is_array($methods)) {
        return [];
    }
    return array_values(array_filter($methods, static fn ($method) => is_array($method)));
}

function pr_find_driver_payment_method(?array $user, string $id): ?array
{
    foreach (pr_driver_payment_methods($user) as $method) {
        if (($method['id'] ?? '') === $id) {
            return $method;
        }
    }
    return null;
}

function pr_global_stats(array $db): array
{
    $completed = array_values(array_filter($db['rides'], static fn ($ride) => ($ride['status'] ?? '') === 'completed'));
    $ratings = [];
    foreach ($db['rides'] as $ride) {
        if (!empty($ride['rating']['stars'])) {
            $ratings[] = (float) $ride['rating']['stars'];
        }
    }
    $revenue = 0.0;
    $fees = 0.0;
    foreach ($completed as $ride) {
        $revenue += (float) ($ride['fare']['total'] ?? 0);
        $fees += (float) ($ride['fare']['serviceFee'] ?? 0);
    }
    return [
        'users' => count($db['users']),
        'clients' => count(array_filter($db['users'], static fn ($u) => ($u['role'] ?? '') === 'client')),
        'drivers' => count(array_filter($db['users'], static fn ($u) => ($u['role'] ?? '') === 'driver')),
        'activeDrivers' => count(array_filter($db['users'], static fn ($u) => ($u['role'] ?? '') === 'driver' && ($u['status'] ?? '') === 'active')),
        'pendingDrivers' => count(array_filter($db['users'], static fn ($u) => ($u['role'] ?? '') === 'driver' && ($u['status'] ?? '') === 'pending')),
        'rides' => count($db['rides']),
        'completed' => count($completed),
        'active' => count(array_filter($db['rides'], static fn ($r) => in_array($r['status'] ?? '', ['searching', 'assigned', 'in_progress'], true))),
        'revenue' => pr_round2($revenue),
        'fees' => pr_round2($fees),
        'deliveries' => count(array_filter($completed, static fn ($r) => ($r['type'] ?? '') === 'delivery')),
        'rating' => $ratings ? pr_round2(array_sum($ratings) / count($ratings)) : 0,
    ];
}

function pr_snapshot(?array $viewer = null): array
{
    $db = pr_load_db();
    $isStaff = $viewer && in_array($viewer['role'] ?? '', ['admin', 'moderator', 'support'], true);
    $publicStats = pr_global_stats($db);
    $settings = $db['settings'];
    $methods = $db['paymentMethods'];
    if (!$viewer) {
        $methods = array_values(array_filter($methods, static fn ($m) => !empty($m['enabled'])));
        $rated = array_values(array_filter($db['rides'], static fn ($r) => !empty($r['rating'])));
        usort($rated, static fn ($a, $b) => strcmp((string) ($b['rating']['createdAt'] ?? ''), (string) ($a['rating']['createdAt'] ?? '')));
        $rated = array_slice($rated, 0, 12);
        $users = [];
        foreach ($rated as $ride) {
            foreach ([$ride['clientId'] ?? null, $ride['driverId'] ?? null] as $id) {
                $u = pr_find_user($db, $id);
                if ($u) {
                    $users[$u['id']] = pr_public_user($u, null);
                }
            }
        }
        return [
            'meta' => $db['meta'],
            'settings' => $settings,
            'paymentMethods' => $methods,
            'users' => array_values($users),
            'rides' => $rated,
            'publicStats' => $publicStats,
            'me' => null,
        ];
    }
    if ($isStaff) {
        $users = array_map(static fn ($u) => pr_public_user($u, $viewer), $db['users']);
        $rides = $db['rides'];
    } elseif (($viewer['role'] ?? '') === 'client') {
        $rides = array_values(array_filter($db['rides'], static fn ($r) => ($r['clientId'] ?? '') === ($viewer['id'] ?? '')));
        $ids = [$viewer['id'] => true];
        foreach ($db['users'] as $u) {
            if (($u['role'] ?? '') === 'driver' && ($u['status'] ?? '') === 'active') {
                $ids[$u['id']] = true;
            }
        }
        foreach ($rides as $ride) {
            if (!empty($ride['driverId'])) {
                $ids[$ride['driverId']] = true;
            }
        }
        $assignedDriverIds = [];
        foreach ($rides as $ride) {
            if (!empty($ride['driverId'])) {
                $assignedDriverIds[$ride['driverId']] = true;
            }
        }
        $users = [];
        foreach ($db['users'] as $u) {
            if (isset($ids[$u['id'] ?? ''])) {
                $users[] = pr_public_user($u, $viewer, isset($assignedDriverIds[$u['id'] ?? '']));
            }
        }
    } else {
        $rides = array_values(array_filter($db['rides'], static fn ($r) => ($r['driverId'] ?? '') === ($viewer['id'] ?? '')));
        $ids = [$viewer['id'] => true];
        foreach ($rides as $ride) {
            if (!empty($ride['clientId'])) {
                $ids[$ride['clientId']] = true;
            }
        }
        $users = [];
        foreach ($db['users'] as $u) {
            if (isset($ids[$u['id'] ?? ''])) {
                $users[] = pr_public_user($u, $viewer);
            }
        }
    }
    return [
        'meta' => $db['meta'],
        'settings' => $settings,
        'paymentMethods' => $methods,
        'users' => $users,
        'rides' => $rides,
        'me' => pr_public_user($viewer, $viewer),
    ];
}

function pr_verify_password(string $password, array $user): bool
{
    $hash = (string) ($user['passwordHash'] ?? '');
    if ($hash === '') {
        return false;
    }
    if (str_starts_with($hash, '$2y$') || str_starts_with($hash, '$argon2')) {
        return password_verify($password, $hash);
    }
    $legacy = hash('sha256', 'pinguiriders::v1:' . $password);
    if (hash_equals($legacy, $hash)) {
        return true;
    }
    $fallback = (string) ($user['passwordHashFallback'] ?? '');
    return $fallback !== '' && hash_equals($fallback, $legacy);
}

function pr_token_create(string $userId): string
{
    $token = bin2hex(random_bytes(32));
    $stmt = pr_pdo()->prepare('INSERT INTO pr_sessions (token, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)');
    $stmt->execute([$token, $userId, gmdate('c'), gmdate('c')]);
    return $token;
}

function pr_token_delete(?string $token): void
{
    if (!$token) {
        return;
    }
    $stmt = pr_pdo()->prepare('DELETE FROM pr_sessions WHERE token = ?');
    $stmt->execute([$token]);
}

function pr_request_token(): ?string
{
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if ($header === '' && function_exists('getallheaders')) {
        foreach (getallheaders() as $key => $value) {
            if (strtolower($key) === 'authorization') {
                $header = $value;
                break;
            }
        }
    }
    if (preg_match('/Bearer\s+(.+)/i', $header, $match)) {
        return trim($match[1]);
    }
    return isset($_GET['token']) ? trim((string) $_GET['token']) : null;
}

function pr_current_user(): ?array
{
    $token = pr_request_token();
    if (!$token) {
        return null;
    }
    $stmt = pr_pdo()->prepare('SELECT * FROM pr_sessions WHERE token = ?');
    $stmt->execute([$token]);
    $session = $stmt->fetch();
    if (!$session) {
        return null;
    }
    $created = strtotime((string) $session['created_at']);
    if ($created && $created < time() - (PR_SESSION_DAYS * 86400)) {
        pr_token_delete($token);
        return null;
    }
    $db = pr_load_db();
    $user = pr_find_user($db, $session['user_id']);
    if (!$user || in_array($user['status'] ?? '', ['suspended', 'rejected'], true)) {
        pr_token_delete($token);
        return null;
    }
    $stmt = pr_pdo()->prepare('UPDATE pr_sessions SET last_seen = ? WHERE token = ?');
    $stmt->execute([gmdate('c'), $token]);
    return $user;
}

function pr_require_user(array $roles = []): array
{
    $user = pr_current_user();
    if (!$user) {
        pr_fail('Inicia sesión para continuar.', 401);
    }
    if ($roles && !in_array($user['role'] ?? '', $roles, true)) {
        pr_fail('No tienes permisos para esta acción.', 403);
    }
    return $user;
}

function pr_fail(string $message, int $status = 400): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo pr_json(['ok' => false, 'error' => $message]);
    exit;
}

function pr_ok(array $payload = []): void
{
    header('Content-Type: application/json; charset=utf-8');
    echo pr_json(array_merge(['ok' => true], $payload));
    exit;
}

function pr_body(): array
{
    $raw = file_get_contents('php://input');
    if (!$raw) {
        return $_POST ?: [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function pr_sanitize_user_for_output(?array $user): ?array
{
    return pr_public_user($user);
}

function pr_notification_items(string $userId): array
{
    $pdo = pr_pdo();
    $stmt = $pdo->prepare('SELECT n.*, r.read_at FROM pr_notifications n LEFT JOIN pr_notification_reads r ON r.notification_id = n.id AND r.user_id = ? WHERE n.user_id IS NULL OR n.user_id = ? ORDER BY n.created_at DESC LIMIT 100');
    $stmt->execute([$userId, $userId]);
    $items = [];
    $unread = 0;
    foreach ($stmt->fetchAll() as $row) {
        $read = !empty($row['read_at']);
        if (!$read) {
            $unread++;
        }
        $items[] = [
            'id' => $row['id'],
            'title' => $row['title'],
            'body' => $row['body'],
            'kind' => $row['kind'],
            'createdAt' => $row['created_at'],
            'read' => $read,
            'readAt' => $row['read_at'],
            'general' => $row['user_id'] === null,
            'data' => pr_decode((string) ($row['data'] ?? '')),
        ];
    }
    return ['items' => $items, 'unread' => $unread];
}

function pr_notification_sent(): array
{
    $pdo = pr_pdo();
    $items = [];
    foreach ($pdo->query('SELECT n.*, u.data AS target_data FROM pr_notifications n LEFT JOIN pr_users u ON u.id = n.user_id ORDER BY n.created_at DESC LIMIT 100') as $row) {
        $targetUser = $row['target_data'] ? pr_decode((string) $row['target_data']) : null;
        $items[] = [
            'id' => $row['id'],
            'title' => $row['title'],
            'body' => $row['body'],
            'kind' => $row['kind'],
            'createdAt' => $row['created_at'],
            'target' => $row['user_id'],
            'targetName' => $targetUser['name'] ?? 'Todos los usuarios',
        ];
    }
    return $items;
}

function pr_send_notification(string $actorId, ?string $targetUserId, string $title, string $body, string $kind = 'info', array $data = []): array
{
    $pdo = pr_pdo();
    $id = pr_uid('ntf');
    $payload = array_merge(['target' => $targetUserId], $data);
    $stmt = $pdo->prepare('INSERT INTO pr_notifications (id, user_id, title, body, kind, created_by, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    $stmt->execute([
        $id,
        $targetUserId,
        mb_substr(trim($title), 0, 190),
        trim($body),
        $kind,
        $actorId,
        gmdate('c'),
        pr_json($payload),
    ]);
    return ['id' => $id, 'title' => $title, 'body' => $body, 'kind' => $kind, 'target' => $targetUserId, 'createdAt' => gmdate('c'), 'data' => $payload];
}

function pr_notify_new_service(array $ride, ?string $driverId): void
{
    if (!$driverId) {
        return;
    }
    $type = ($ride['type'] ?? 'ride') === 'delivery' ? 'delivery' : 'viaje';
    $code = (string) ($ride['code'] ?? '');
    $pickup = trim((string) ($ride['pickup']['address'] ?? 'Origen'));
    $dropoff = trim((string) ($ride['dropoff']['address'] ?? 'Destino'));
    $currency = (string) ($ride['fare']['currency'] ?? 'MXN');
    $earnings = (float) ($ride['fare']['driverEarnings'] ?? $ride['fare']['total'] ?? 0);
    $title = 'Nueva solicitud de ' . $type;
    $body = 'Servicio ' . $code . ': ' . mb_substr($pickup, 0, 70) . ' → ' . mb_substr($dropoff, 0, 70)
        . '. Recibes ' . $currency . ' ' . number_format($earnings, 2) . '.';
    $db = pr_load_db();
    $client = pr_find_user($db, $ride['clientId'] ?? null);
    pr_send_notification('system', $driverId, $title, $body, 'request', [
        'rideId' => (string) ($ride['id'] ?? ''),
        'rideCode' => $code,
        'rideType' => (string) ($ride['type'] ?? 'ride'),
        'clientId' => (string) ($ride['clientId'] ?? ''),
        'clientName' => (string) ($client['name'] ?? 'Cliente'),
        'clientPhone' => (string) ($client['phone'] ?? ''),
        'pickup' => $pickup,
        'dropoff' => $dropoff,
    ]);
}

function pr_notify_admins(string $title, string $body, string $kind = 'info'): void
{
    $db = pr_load_db();
    foreach ($db['users'] as $user) {
        if (($user['role'] ?? '') === 'admin' && ($user['status'] ?? '') !== 'suspended') {
            pr_send_notification('system', (string) $user['id'], $title, $body, $kind);
        }
    }
}

function pr_notify_payment_received(array $ride, array $method): void
{
    if (empty($ride['driverId'])) {
        return;
    }
    $db = pr_load_db();
    $client = pr_find_user($db, $ride['clientId'] ?? null);
    $clientName = (string) ($client['name'] ?? 'Un cliente');
    $methodName = (string) ($method['name'] ?? 'método registrado');
    $reference = (string) ($ride['payment']['reference'] ?? '');
    $currency = (string) ($ride['fare']['currency'] ?? 'MXN');
    $total = (float) ($ride['fare']['total'] ?? 0);
    $title = 'Pago recibido';
    $body = $clientName . ' registró el pago del servicio ' . ($ride['code'] ?? '') . ' por ' . $currency . ' '
        . number_format($total, 2) . ' con ' . $methodName
        . ($reference !== '' ? ' (ref. ' . $reference . ')' : '') . '.';
    pr_send_notification('system', (string) $ride['driverId'], $title, $body, 'success');
}
