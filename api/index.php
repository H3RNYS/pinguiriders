<?php
declare(strict_types=1);

require __DIR__ . '/lib.php';

function pr_cors(): void
{
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Headers: Content-Type, Authorization');
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Pragma: no-cache');
    header('Expires: 0');
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
}

function pr_save_all_users(array $db): void
{
    foreach ($db['users'] as $user) {
        pr_save_user(pr_pdo(), $user);
    }
}

function pr_save_all_rides(array $db): void
{
    foreach ($db['rides'] as $ride) {
        pr_save_ride(pr_pdo(), $ride);
    }
}

function pr_ride_with_users(array $db, array $ride): array
{
    $ride['client'] = pr_public_user(pr_find_user($db, $ride['clientId'] ?? null), ['id' => '__staff__', 'role' => 'admin']);
    $ride['driver'] = pr_public_user(pr_find_user($db, $ride['driverId'] ?? null), ['id' => '__staff__', 'role' => 'admin']);
    return $ride;
}

function pr_validate_ride_location(?array $point): bool
{
    return is_array($point) && is_numeric($point['lat'] ?? null) && is_numeric($point['lng'] ?? null);
}

pr_cors();

try {
    $action = (string) ($_GET['action'] ?? 'public');
    $pdo = pr_pdo();

    if ($action === 'public') {
        pr_ok(['db' => pr_snapshot(null)]);
    }

    if ($action === 'session') {
        $user = pr_current_user();
        if (!$user) {
            pr_fail('Tu sesión expiró. Inicia sesión de nuevo.', 401);
        }
        pr_ok(['user' => pr_public_user($user, $user), 'db' => pr_snapshot($user)]);
    }

    if ($action === 'login') {
        $body = pr_body();
        $identifier = mb_strtolower(trim((string) ($body['identifier'] ?? '')));
        $password = (string) ($body['password'] ?? '');
        if ($identifier === '' || $password === '') {
            pr_fail('Escribe tu correo o usuario y tu contraseña.');
        }
        $db = pr_load_db();
        $user = null;
        foreach ($db['users'] as $candidate) {
            if (mb_strtolower((string) ($candidate['email'] ?? '')) === $identifier || mb_strtolower((string) ($candidate['username'] ?? '')) === $identifier) {
                $user = $candidate;
                break;
            }
        }
        if (!$user || !pr_verify_password($password, $user)) {
            pr_fail('Correo, usuario o contraseña incorrectos.', 401);
        }
        if (($user['status'] ?? '') === 'suspended') {
            pr_fail('Tu cuenta está suspendida. Contacta a soporte.', 403);
        }
        if (($user['status'] ?? '') === 'rejected') {
            pr_fail('Tu solicitud de conductor fue rechazada. Contacta a soporte.', 403);
        }
        $token = pr_token_create((string) $user['id']);
        pr_ok(['token' => $token, 'user' => pr_public_user($user, $user), 'db' => pr_snapshot($user)]);
    }

    if ($action === 'logout') {
        pr_token_delete(pr_request_token());
        pr_ok();
    }

    if ($action === 'registerClient' || $action === 'registerDriver') {
        $body = pr_body();
        $db = pr_load_db();
        $email = mb_strtolower(trim((string) ($body['email'] ?? '')));
        $name = trim((string) ($body['name'] ?? ''));
        $password = (string) ($body['password'] ?? '');
        if ($name === '') {
            pr_fail('Escribe tu nombre completo.');
        }
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            pr_fail('Escribe un correo electrónico válido.');
        }
        if (pr_user_by_email($db, $email)) {
            pr_fail('Ese correo ya está registrado.');
        }
        if (mb_strlen($password) < 6) {
            pr_fail('La contraseña debe tener al menos 6 caracteres.');
        }
        $isDriver = $action === 'registerDriver';
        $location = is_array($body['location'] ?? null) ? $body['location'] : null;
        if ($isDriver) {
            $vehicle = is_array($body['vehicle'] ?? null) ? $body['vehicle'] : [];
            if (trim((string) ($vehicle['plate'] ?? '')) === '' || trim((string) ($vehicle['make'] ?? '')) === '' || trim((string) ($vehicle['model'] ?? '')) === '') {
                pr_fail('Completa los datos del vehículo y la placa.');
            }
            if (!pr_validate_ride_location($location)) {
                pr_fail('Indica tu ubicación o zona de operación.');
            }
        }
        $user = [
            'id' => pr_uid('usr'),
            'role' => $isDriver ? 'driver' : 'client',
            'name' => $name,
            'username' => pr_make_username($db, $email),
            'email' => $email,
            'phone' => trim((string) ($body['phone'] ?? '')),
            'passwordHash' => password_hash($password, PASSWORD_DEFAULT),
            'status' => $isDriver ? 'pending' : 'active',
            'createdAt' => gmdate('c'),
            'location' => $location,
        ];
        if ($isDriver) {
            $user['driver'] = [
                'vehicle' => [
                    'type' => pr_vehicle_type($vehicle['type'] ?? 'car'),
                    'make' => trim((string) ($vehicle['make'] ?? '')),
                    'model' => trim((string) ($vehicle['model'] ?? '')),
                    'year' => trim((string) ($vehicle['year'] ?? '')),
                    'color' => trim((string) ($vehicle['color'] ?? '')),
                    'plate' => mb_strtoupper(trim((string) ($vehicle['plate'] ?? ''))),
                ],
                'license' => trim((string) ($body['license'] ?? '')),
                'zone' => trim((string) ($body['zone'] ?? '')),
                'available' => false,
                'baseRating' => 5,
                'approvedAt' => null,
                'paymentMethods' => [],
            ];
        }
        pr_save_user($pdo, $user);
        $token = pr_token_create((string) $user['id']);
        pr_ok(['token' => $token, 'user' => pr_public_user($user, $user), 'db' => pr_snapshot($user)]);
    }

    if ($action === 'updateProfile') {
        $viewer = pr_require_user();
        $body = pr_body();
        $db = pr_load_db();
        $user = pr_find_user($db, (string) $viewer['id']);
        if (!$user) {
            pr_fail('Usuario no encontrado.', 404);
        }
        if (array_key_exists('email', $body)) {
            $email = mb_strtolower(trim((string) $body['email']));
            if ($email !== '' && pr_user_by_email($db, $email, (string) $user['id'])) {
                pr_fail('Ese correo ya está en uso.');
            }
            if ($email !== '') {
                $user['email'] = $email;
            }
        }
        if (array_key_exists('name', $body)) {
            $user['name'] = trim((string) $body['name']);
        }
        if (array_key_exists('phone', $body)) {
            $user['phone'] = trim((string) $body['phone']);
        }
        if (array_key_exists('location', $body)) {
            $user['location'] = $body['location'];
        }
        if (!empty($body['password'])) {
            if (mb_strlen((string) $body['password']) < 6) {
                pr_fail('La contraseña debe tener al menos 6 caracteres.');
            }
            $user['passwordHash'] = password_hash((string) $body['password'], PASSWORD_DEFAULT);
            unset($user['passwordHashFallback']);
        }
        if (($user['role'] ?? '') === 'driver' && isset($user['driver'])) {
            if (is_array($body['vehicle'] ?? null)) {
                foreach (['type', 'make', 'model', 'year', 'color', 'plate'] as $key) {
                    if (array_key_exists($key, $body['vehicle'])) {
                        $user['driver']['vehicle'][$key] = trim((string) $body['vehicle'][$key]);
                    }
                }
                $user['driver']['vehicle']['type'] = pr_vehicle_type($user['driver']['vehicle']['type'] ?? 'car');
                if (!empty($user['driver']['vehicle']['plate'])) {
                    $user['driver']['vehicle']['plate'] = mb_strtoupper($user['driver']['vehicle']['plate']);
                }
            }
            if (array_key_exists('license', $body)) {
                $user['driver']['license'] = trim((string) $body['license']);
            }
            if (array_key_exists('zone', $body)) {
                $user['driver']['zone'] = trim((string) $body['zone']);
            }
        }
        pr_save_user($pdo, $user);
        pr_ok(['user' => pr_public_user($user, $user), 'db' => pr_snapshot($user)]);
    }

    if ($action === 'setDriverAvailability') {
        $viewer = pr_require_user(['driver']);
        $body = pr_body();
        $db = pr_load_db();
        $user = pr_find_user($db, (string) $viewer['id']);
        if (!$user) {
            pr_fail('Conductor no encontrado.', 404);
        }
        if (($user['status'] ?? '') !== 'active') {
            pr_fail('Tu cuenta aún no está aprobada.');
        }
        if (pr_active_ride_for_driver($db, (string) $user['id'])) {
            pr_fail('Tienes un servicio activo. Termínalo para cambiar tu disponibilidad.');
        }
        $user['driver']['available'] = (bool) ($body['available'] ?? false);
        pr_save_user($pdo, $user);
        pr_ok(['user' => pr_public_user($user, $user), 'db' => pr_snapshot($user)]);
    }

    if ($action === 'updateDriverLocation') {
        $viewer = pr_require_user(['driver']);
        $body = pr_body();
        $location = $body['location'] ?? null;
        if (!pr_validate_ride_location($location)) {
            pr_fail('Ubicación no válida.');
        }
        $db = pr_load_db();
        $user = pr_find_user($db, (string) $viewer['id']);
        if (!$user) {
            pr_fail('Conductor no encontrado.', 404);
        }
        $user['location'] = $location;
        pr_save_user($pdo, $user);
        pr_ok(['user' => pr_public_user($user, $user), 'db' => pr_snapshot($user)]);
    }

    if ($action === 'createRide') {
        $viewer = pr_require_user(['client']);
        $body = pr_body();
        $db = pr_load_db();
        $client = pr_find_user($db, (string) $viewer['id']);
        if (!$client) {
            pr_fail('Cliente no encontrado.', 404);
        }
        if (pr_active_ride_for_client($db, (string) $client['id'])) {
            pr_fail('Ya tienes un servicio activo. Termínalo antes de solicitar otro.');
        }
        $pickup = $body['pickup'] ?? null;
        $dropoff = $body['dropoff'] ?? null;
        if (!pr_validate_ride_location($pickup) || !pr_validate_ride_location($dropoff)) {
            pr_fail('Selecciona un origen y un destino válidos.');
        }
        $type = (string) ($body['type'] ?? 'ride');
        if (!in_array($type, ['ride', 'delivery'], true)) {
            pr_fail('Tipo de servicio no válido.');
        }
        $vehicleType = pr_vehicle_type($body['vehicleType'] ?? 'car');
        $distance = (float) ($body['distanceKm'] ?? 0);
        $duration = (float) ($body['durationMin'] ?? 0);
        if ($distance <= 0 || !is_finite($distance)) {
            pr_fail('No pudimos calcular la distancia del recorrido.');
        }
        $quote = pr_compute_quote($db['settings']['pricing'] ?? [], $type, $distance, $duration, $vehicleType);
        $package = null;
        if ($type === 'delivery') {
            $pkg = is_array($body['package'] ?? null) ? $body['package'] : [];
            $package = [
                'description' => trim((string) ($pkg['description'] ?? '')),
                'size' => trim((string) ($pkg['size'] ?? '')),
                'recipient' => trim((string) ($pkg['recipient'] ?? '')),
                'recipientPhone' => trim((string) ($pkg['recipientPhone'] ?? '')),
            ];
        }
        $route = is_array($body['route'] ?? null) ? $body['route'] : null;
        $ride = [
            'id' => pr_uid('ride'),
            'code' => 'PR-' . mb_strtoupper(bin2hex(random_bytes(2))),
            'clientId' => $client['id'],
            'driverId' => null,
            'type' => $type,
            'vehicleType' => $vehicleType,
            'status' => 'searching',
            'pickup' => $pickup,
            'dropoff' => $dropoff,
            'distanceKm' => pr_round2($distance),
            'durationMin' => (int) round($duration),
            'route' => is_array($route) && count($route) > 1 ? $route : null,
            'notes' => trim((string) ($body['notes'] ?? '')),
            'package' => $package,
            'fare' => $quote,
            'paymentStatus' => 'pending',
            'payment' => null,
            'rating' => null,
            'createdAt' => gmdate('c'),
            'assignedAt' => null,
            'startedAt' => null,
            'completedAt' => null,
            'cancelledAt' => null,
            'assignment' => null,
            'declinedBy' => [],
        ];
        $db['rides'] = array_merge([$ride], $db['rides']);
        $chosen = pr_assign_nearest($db, $db['rides'][0]);
        pr_save_ride($pdo, $db['rides'][0]);
        pr_save_all_users($db);
        if ($chosen) {
            pr_notify_new_service($db['rides'][0], (string) $chosen['id']);
        }
        pr_ok([
            'ride' => pr_ride_with_users($db, $db['rides'][0]),
            'driver' => $chosen ? pr_public_user($chosen, $viewer) : null,
            'db' => pr_snapshot($viewer),
        ]);
    }

    if ($action === 'retryAssign') {
        $viewer = pr_require_user(['client', 'admin', 'moderator', 'support']);
        $body = pr_body();
        $db = pr_load_db();
        $ride = pr_find_ride($db, (string) ($body['rideId'] ?? ''));
        if (!$ride) {
            pr_fail('Servicio no encontrado.', 404);
        }
        if (!in_array($viewer['role'], ['admin', 'moderator', 'support'], true) && ($ride['clientId'] ?? '') !== $viewer['id']) {
            pr_fail('No puedes asignar este servicio.', 403);
        }
        if (($ride['status'] ?? '') !== 'searching') {
            pr_fail('Este servicio ya tiene conductor.');
        }
        $index = null;
        foreach ($db['rides'] as $i => $item) {
            if (($item['id'] ?? '') === ($ride['id'] ?? '')) {
                $index = $i;
                break;
            }
        }
        $chosen = pr_assign_nearest($db, $db['rides'][$index]);
        pr_save_ride($pdo, $db['rides'][$index]);
        pr_save_all_users($db);
        if ($chosen) {
            pr_notify_new_service($db['rides'][$index], (string) $chosen['id']);
        }
        pr_ok([
            'ride' => pr_ride_with_users($db, $db['rides'][$index]),
            'driver' => $chosen ? pr_public_user($chosen, $viewer) : null,
            'db' => pr_snapshot($viewer),
        ]);
    }

    if ($action === 'assignRideToDriver') {
        $viewer = pr_require_user(['admin', 'moderator']);
        $body = pr_body();
        $db = pr_load_db();
        $ride = pr_find_ride($db, (string) ($body['rideId'] ?? ''));
        $driver = pr_find_user($db, (string) ($body['driverId'] ?? ''));
        if (!$ride) {
            pr_fail('Servicio no encontrado.', 404);
        }
        if (!$driver || ($driver['role'] ?? '') !== 'driver') {
            pr_fail('Conductor no encontrado.');
        }
        if (in_array($ride['status'] ?? '', ['completed', 'cancelled'], true)) {
            pr_fail('El servicio ya está cerrado.');
        }
        if (($driver['status'] ?? '') !== 'active') {
            pr_fail('El conductor no está aprobado.');
        }
        if (pr_vehicle_type($ride['vehicleType'] ?? 'car') !== pr_vehicle_type($driver['driver']['vehicle']['type'] ?? 'car')) {
            pr_fail('El vehículo del conductor no coincide con el tipo solicitado.');
        }
        $already = ($ride['driverId'] ?? null) === ($driver['id'] ?? null);
        if (!$already && (($driver['driver']['available'] ?? true) === false)) {
            pr_fail('El conductor no está disponible.');
        }
        if (!$already && pr_active_ride_for_driver($db, (string) $driver['id'], (string) $ride['id'])) {
            pr_fail('El conductor ya tiene otro servicio asignado.');
        }
        if (!($already && ($ride['status'] ?? '') === 'assigned')) {
            if (!empty($ride['driverId']) && !$already) {
                pr_release_driver($db, $ride);
            }
            $ride['driverId'] = $driver['id'];
            $ride['status'] = 'assigned';
            $ride['assignedAt'] = gmdate('c');
            $ride['assignment'] = [
                'distanceToPickupKm' => pr_haversine_km($ride['pickup'] ?? null, $driver['location'] ?? null),
                'assignedAt' => $ride['assignedAt'],
                'automatic' => false,
                'assignedBy' => $viewer['id'],
            ];
            foreach ($db['users'] as &$candidate) {
                if (($candidate['id'] ?? '') === ($driver['id'] ?? '')) {
                    $candidate['driver']['available'] = false;
                    break;
                }
            }
            unset($candidate);
            foreach ($db['rides'] as &$item) {
                if (($item['id'] ?? '') === ($ride['id'] ?? '')) {
                    $item = $ride;
                    break;
                }
            }
            unset($item);
            pr_save_ride($pdo, $ride);
            pr_save_all_users($db);
            pr_notify_new_service($ride, (string) $driver['id']);
        }
        pr_ok(['ride' => pr_ride_with_users($db, $ride), 'db' => pr_snapshot($viewer)]);
    }

    if ($action === 'clientCancelRide') {
        $viewer = pr_require_user();
        $body = pr_body();
        $db = pr_load_db();
        $ride = pr_find_ride($db, (string) ($body['rideId'] ?? ''));
        if (!$ride) {
            pr_fail('Servicio no encontrado.', 404);
        }
        $isStaff = in_array($viewer['role'], ['admin', 'moderator', 'support'], true);
        if (($ride['clientId'] ?? '') !== $viewer['id'] && !$isStaff) {
            pr_fail('No puedes cancelar este servicio.', 403);
        }
        if (!in_array($ride['status'] ?? '', ['searching', 'assigned'], true)) {
            pr_fail('Este servicio ya no se puede cancelar.');
        }
        pr_release_driver($db, $ride);
        $ride['status'] = 'cancelled';
        $ride['cancelledAt'] = gmdate('c');
        pr_save_ride($pdo, $ride);
        pr_save_all_users($db);
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'driverRideAction') {
        $viewer = pr_require_user(['driver']);
        $body = pr_body();
        $actionName = (string) ($body['rideAction'] ?? '');
        $db = pr_load_db();
        $ride = pr_find_ride($db, (string) ($body['rideId'] ?? ''));
        if (!$ride || ($ride['driverId'] ?? '') !== $viewer['id']) {
            pr_fail('Servicio no encontrado.', 404);
        }
        $driver = pr_find_user($db, (string) $viewer['id']);
        if ($actionName === 'start') {
            if (($ride['status'] ?? '') !== 'assigned') {
                pr_fail('El servicio no está listo para iniciar.');
            }
            $ride['status'] = 'in_progress';
            $ride['startedAt'] = gmdate('c');
            pr_save_ride($pdo, $ride);
            pr_ok(['db' => pr_snapshot($viewer)]);
        }
        if ($actionName === 'complete') {
            if (($ride['status'] ?? '') !== 'in_progress') {
                pr_fail('Primero inicia el servicio.');
            }
            $ride['status'] = 'completed';
            $ride['completedAt'] = gmdate('c');
            foreach ($db['users'] as &$candidate) {
                if (($candidate['id'] ?? '') === $viewer['id'] && !empty($candidate['driver'])) {
                    $candidate['driver']['available'] = true;
                }
            }
            unset($candidate);
            pr_save_ride($pdo, $ride);
            pr_save_all_users($db);
            pr_ok(['db' => pr_snapshot($viewer)]);
        }
        if ($actionName === 'decline') {
            if (($ride['status'] ?? '') !== 'assigned') {
                pr_fail('Solo puedes liberar un servicio asignado.');
            }
            $ride['declinedBy'] = array_values(array_unique(array_merge($ride['declinedBy'] ?? [], [$viewer['id']])));
            pr_release_driver($db, $ride);
            $ride['driverId'] = null;
            $ride['status'] = 'searching';
            $ride['assignment'] = null;
            $chosen = pr_assign_nearest($db, $ride);
            foreach ($db['rides'] as &$item) {
                if (($item['id'] ?? '') === ($ride['id'] ?? '')) {
                    $item = $ride;
                    break;
                }
            }
            unset($item);
            pr_save_ride($pdo, $ride);
            pr_save_all_users($db);
            if ($chosen) {
                pr_notify_new_service($ride, (string) $chosen['id']);
            }
            pr_ok(['reassigned' => !empty($ride['driverId']), 'db' => pr_snapshot($viewer)]);
        }
        pr_fail('Acción no válida.');
    }

    if ($action === 'rateRide') {
        $viewer = pr_require_user(['client']);
        $body = pr_body();
        $db = pr_load_db();
        $ride = pr_find_ride($db, (string) ($body['rideId'] ?? ''));
        if (!$ride || ($ride['clientId'] ?? '') !== $viewer['id']) {
            pr_fail('Servicio no encontrado.', 404);
        }
        if (($ride['status'] ?? '') !== 'completed') {
            pr_fail('Solo puedes opinar de servicios completados.');
        }
        if (!empty($ride['rating'])) {
            pr_fail('Ya enviaste tu opinión para este servicio.');
        }
        $stars = (int) ($body['stars'] ?? 0);
        if ($stars < 1 || $stars > 5) {
            pr_fail('Elige una calificación de 1 a 5 estrellas.');
        }
        $ride['rating'] = [
            'stars' => $stars,
            'comment' => mb_substr(trim((string) ($body['comment'] ?? '')), 0, 500),
            'createdAt' => gmdate('c'),
        ];
        pr_save_ride($pdo, $ride);
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'markRidePaid') {
        $viewer = pr_require_user();
        $body = pr_body();
        $db = pr_load_db();
        $ride = pr_find_ride($db, (string) ($body['rideId'] ?? ''));
        if (!$ride) {
            pr_fail('Servicio no encontrado.', 404);
        }
        $isStaff = in_array($viewer['role'], ['admin', 'moderator', 'support'], true);
        if (($ride['clientId'] ?? '') !== $viewer['id'] && !$isStaff) {
            pr_fail('No puedes registrar el pago de este servicio.', 403);
        }
        if (($ride['paymentStatus'] ?? '') === 'paid') {
            pr_fail('Este servicio ya está pagado.');
        }
        if (($ride['status'] ?? '') === 'cancelled') {
            pr_fail('No puedes pagar un servicio cancelado.');
        }
        if (empty($ride['driverId'])) {
            pr_fail('Aún no hay un conductor asignado para recibir el pago.');
        }
        $driver = pr_find_user($db, (string) $ride['driverId']);
        if (!$driver) {
            pr_fail('No encontramos al conductor asignado.', 404);
        }
        $methodId = (string) ($body['methodId'] ?? '');
        $method = pr_find_driver_payment_method($driver, $methodId);
        if (!$method) {
            pr_fail('Método de pago no válido para este conductor.');
        }
        if (array_key_exists('enabled', $method) && empty($method['enabled'])) {
            pr_fail('Ese método de pago del conductor está deshabilitado.');
        }
        $reference = trim((string) ($body['reference'] ?? ''));
        if ($reference === '') {
            $reference = (string) ($ride['code'] ?? '');
        }
        $now = gmdate('c');
        $payment = is_array($ride['payment'] ?? null) ? $ride['payment'] : [];
        unset($payment['rejectionReason'], $payment['rejectedAt'], $payment['rejectedBy'], $payment['reviewComment']);
        $payment = array_merge($payment, [
            'methodId' => $method['id'],
            'methodName' => $method['name'],
            'methodType' => $method['type'] ?? '',
            'driverId' => $driver['id'],
            'driverName' => $driver['name'] ?? '',
            'reference' => $reference,
            'status' => 'paid',
            'submittedAt' => $now,
            'submittedBy' => $viewer['id'],
            'paidAt' => $now,
            'recordedBy' => $viewer['id'],
        ]);
        $ride['paymentStatus'] = 'paid';
        $ride['payment'] = $payment;
        pr_save_ride($pdo, $ride);
        pr_notify_payment_received($ride, $method);
        if (($ride['clientId'] ?? '') !== $viewer['id']) {
            pr_send_notification('system', (string) $ride['clientId'], 'Pago registrado', 'El pago del servicio ' . ($ride['code'] ?? '') . ' fue registrado para el conductor.', 'success');
        }
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'setPaymentStatus') {
        $viewer = pr_require_user(['admin', 'support']);
        $body = pr_body();
        $status = (string) ($body['status'] ?? '');
        if (!in_array($status, ['pending', 'paid', 'refunded'], true)) {
            pr_fail('Estatus de pago no válido.');
        }
        $db = pr_load_db();
        $ride = pr_find_ride($db, (string) ($body['rideId'] ?? ''));
        if (!$ride) {
            pr_fail('Servicio no encontrado.', 404);
        }
        $ride['paymentStatus'] = $status;
        if ($status === 'paid') {
            $payment = is_array($ride['payment'] ?? null) ? $ride['payment'] : [];
            $payment['status'] = 'paid';
            $payment['paidAt'] = $payment['paidAt'] ?? gmdate('c');
            $payment['approvedAt'] = gmdate('c');
            $payment['approvedBy'] = $viewer['id'];
            $ride['payment'] = $payment;
        }
        if ($status === 'refunded') {
            $payment = is_array($ride['payment'] ?? null) ? $ride['payment'] : [];
            $payment['status'] = 'refunded';
            $payment['refundedAt'] = gmdate('c');
            $payment['refundedBy'] = $viewer['id'];
            $ride['payment'] = $payment;
        }
        if ($status === 'paid' && empty($ride['payment'])) {
            $ride['payment'] = [
                'methodId' => null,
                'methodName' => 'Registrado por administración',
                'reference' => $ride['code'],
                'status' => 'paid',
                'paidAt' => gmdate('c'),
                'approvedAt' => gmdate('c'),
                'approvedBy' => $viewer['id'],
                'recordedBy' => $viewer['id'],
            ];
        }
        pr_save_ride($pdo, $ride);
        if (!empty($ride['clientId']) && in_array($status, ['paid', 'refunded'], true)) {
            $title = $status === 'paid' ? 'Pago registrado' : 'Pago reembolsado';
            $message = $status === 'paid'
                ? 'El pago del servicio ' . ($ride['code'] ?? '') . ' fue registrado.'
                : 'El pago del servicio ' . ($ride['code'] ?? '') . ' fue reembolsado.';
            pr_send_notification('system', (string) $ride['clientId'], $title, $message, 'success');
        }
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'adminUpdateRide') {
        $viewer = pr_require_user(['admin', 'moderator', 'support']);
        $body = pr_body();
        $db = pr_load_db();
        $ride = pr_find_ride($db, (string) ($body['rideId'] ?? ''));
        if (!$ride) {
            pr_fail('Servicio no encontrado.', 404);
        }
        if (array_key_exists('fareTotal', $body)) {
            $total = (float) $body['fareTotal'];
            if (!is_finite($total) || $total <= 0) {
                pr_fail('El costo debe ser mayor a cero.');
            }
            $fare = $ride['fare'] ?? [];
            $fee = (float) ($fare['serviceFee'] ?? 0);
            $ride['fare'] = array_merge($fare, [
                'total' => pr_round2($total),
                'subtotal' => pr_round2(max(0, $total - $fee)),
                'driverEarnings' => pr_round2($total - $fee),
                'adminAdjusted' => true,
                'adjustedBy' => $viewer['id'],
                'adjustedAt' => gmdate('c'),
            ]);
        }
        if (!empty($body['status']) && $body['status'] !== ($ride['status'] ?? '')) {
            $status = (string) $body['status'];
            if (!in_array($status, ['searching', 'assigned', 'in_progress', 'completed', 'cancelled'], true)) {
                pr_fail('Estatus no válido.');
            }
            if (in_array($ride['status'] ?? '', ['completed', 'cancelled'], true)) {
                pr_release_driver($db, $ride);
            }
            if (in_array($status, ['completed', 'cancelled'], true)) {
                pr_release_driver($db, $ride);
                if ($status === 'completed' && empty($ride['completedAt'])) {
                    $ride['completedAt'] = gmdate('c');
                }
                if ($status === 'cancelled' && empty($ride['cancelledAt'])) {
                    $ride['cancelledAt'] = gmdate('c');
                }
            }
            if ($status === 'in_progress' && ($ride['status'] ?? '') === 'assigned' && empty($ride['startedAt'])) {
                $ride['startedAt'] = gmdate('c');
            }
            $ride['status'] = $status;
            if ($status === 'searching') {
                pr_release_driver($db, $ride);
                $ride['driverId'] = null;
                $ride['assignment'] = null;
            }
        }
        if (array_key_exists('notes', $body)) {
            $ride['notes'] = trim((string) $body['notes']);
        }
        pr_save_ride($pdo, $ride);
        pr_save_all_users($db);
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'approveDriver') {
        $viewer = pr_require_user(['admin']);
        $body = pr_body();
        $approve = (bool) ($body['approve'] ?? false);
        $db = pr_load_db();
        $user = pr_find_user($db, (string) ($body['userId'] ?? ''));
        if (!$user || ($user['role'] ?? '') !== 'driver') {
            pr_fail('Conductor no encontrado.', 404);
        }
        $user['status'] = $approve ? 'active' : 'rejected';
        if (isset($user['driver'])) {
            $user['driver']['available'] = $approve;
            $user['driver']['approvedAt'] = $approve ? gmdate('c') : null;
            $user['driver']['reviewedBy'] = $viewer['id'];
            $user['driver']['reviewedAt'] = gmdate('c');
        }
        pr_save_user($pdo, $user);
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'setUserStatus') {
        $viewer = pr_require_user(['admin', 'moderator']);
        $body = pr_body();
        $status = (string) ($body['status'] ?? '');
        if (!in_array($status, ['active', 'suspended', 'pending', 'rejected'], true)) {
            pr_fail('Estatus no válido.');
        }
        $db = pr_load_db();
        $user = pr_find_user($db, (string) ($body['userId'] ?? ''));
        if (!$user) {
            pr_fail('Usuario no encontrado.', 404);
        }
        if (($user['role'] ?? '') === 'admin') {
            pr_fail('La cuenta administradora no se puede modificar.');
        }
        $user['status'] = $status;
        $changed = [];
        if ($status === 'suspended') {
            foreach ($db['rides'] as &$ride) {
                if (($ride['driverId'] ?? '') === ($user['id'] ?? '') && in_array($ride['status'] ?? '', ['assigned', 'in_progress'], true)) {
                    pr_release_driver($db, $ride);
                    $ride['driverId'] = null;
                    $ride['status'] = 'searching';
                    $ride['assignment'] = null;
                    $changed[] = $ride['id'];
                }
            }
            unset($ride);
            if (($user['role'] ?? '') === 'driver') {
                foreach ($db['rides'] as &$ride) {
                    if (in_array($ride['id'] ?? '', $changed, true)) {
                        pr_assign_nearest($db, $ride, [(string) $user['id']]);
                    }
                }
                unset($ride);
            }
        }
        pr_save_user($pdo, $user);
        pr_save_all_users($db);
        pr_save_all_rides($db);
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'setUserRole') {
        $viewer = pr_require_user(['admin']);
        $body = pr_body();
        $role = (string) ($body['role'] ?? '');
        if (!in_array($role, ['client', 'moderator', 'support'], true)) {
            pr_fail('Solo puedes asignar Cliente, Moderador o Atención al cliente.');
        }
        $db = pr_load_db();
        $user = pr_find_user($db, (string) ($body['userId'] ?? ''));
        if (!$user) {
            pr_fail('Usuario no encontrado.', 404);
        }
        if (($user['role'] ?? '') === 'admin') {
            pr_fail('No se puede cambiar el rol del administrador.');
        }
        $user['role'] = $role;
        $user['roleChangedAt'] = gmdate('c');
        $user['roleChangedBy'] = $viewer['id'];
        pr_save_user($pdo, $user);
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'createInternalUser') {
        $viewer = pr_require_user(['admin']);
        $body = pr_body();
        $db = pr_load_db();
        $email = mb_strtolower(trim((string) ($body['email'] ?? '')));
        $role = (string) ($body['role'] ?? '');
        $password = (string) ($body['password'] ?? '');
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            pr_fail('Escribe un correo válido.');
        }
        if (!in_array($role, ['moderator', 'support'], true)) {
            pr_fail('Rol interno no válido.');
        }
        if (pr_user_by_email($db, $email)) {
            pr_fail('Ese correo ya está registrado.');
        }
        if (mb_strlen($password) < 8) {
            pr_fail('La contraseña interna debe tener al menos 8 caracteres.');
        }
        $user = [
            'id' => pr_uid('usr'),
            'role' => $role,
            'name' => trim((string) ($body['name'] ?? '')) ?: 'Equipo interno',
            'username' => pr_make_username($db, $email),
            'email' => $email,
            'phone' => trim((string) ($body['phone'] ?? '')),
            'passwordHash' => password_hash($password, PASSWORD_DEFAULT),
            'status' => 'active',
            'createdAt' => gmdate('c'),
            'location' => null,
        ];
        pr_save_user($pdo, $user);
        pr_ok(['user' => pr_public_user($user, $viewer), 'db' => pr_snapshot($viewer)]);
    }

    if ($action === 'savePricing') {
        $viewer = pr_require_user(['admin']);
        $body = pr_body();
        $db = pr_load_db();
        $defaults = pr_default_settings()['pricing'];
        $pricing = $db['settings']['pricing'] ?? $defaults;
        $carKeys = ['baseFare', 'perKm', 'perMin', 'minFare', 'deliveryBase', 'deliveryPerKm', 'deliveryMin'];
        $vehicles = is_array($pricing['vehicles'] ?? null) ? $pricing['vehicles'] : [];
        $ratesByVehicle = [];
        foreach (['car', 'moto'] as $vehicleType) {
            $existing = is_array($vehicles[$vehicleType] ?? null) ? $vehicles[$vehicleType] : [];
            if ($vehicleType === 'car' && !$existing) {
                foreach ($carKeys as $key) {
                    $existing[$key] = $pricing[$key] ?? $defaults[$vehicleType][$key];
                }
            }
            $ratesByVehicle[$vehicleType] = array_merge($defaults['vehicles'][$vehicleType], $existing);
        }
        $validateValue = static function ($raw, string $key): float {
            $value = (float) $raw;
            if (!is_finite($value) || $value < 0) {
                pr_fail('Revisa los valores de la tarifa.');
            }
            if ($key === 'serviceFeePct' && $value > 100) {
                pr_fail('El porcentaje de servicio no puede pasar de 100.');
            }
            return pr_round2($value);
        };
        $globalKeys = ['serviceFeePct', 'avgSpeedKmh', 'roadFactor', 'exchangeRate'];
        foreach ($globalKeys as $key) {
            if (array_key_exists($key, $body)) {
                $pricing[$key] = $validateValue($body[$key], $key);
            }
        }
        foreach ($carKeys as $key) {
            if (array_key_exists($key, $body)) {
                $pricing[$key] = $validateValue($body[$key], $key);
                $ratesByVehicle['car'][$key] = $pricing[$key];
            }
        }
        $bodyVehicles = is_array($body['vehicles'] ?? null) ? $body['vehicles'] : [];
        foreach (['car', 'moto'] as $vehicleType) {
            $input = is_array($bodyVehicles[$vehicleType] ?? null) ? $bodyVehicles[$vehicleType] : [];
            foreach ($carKeys as $key) {
                if (array_key_exists($key, $input)) {
                    $ratesByVehicle[$vehicleType][$key] = $validateValue($input[$key], $key);
                }
            }
        }
        $pricing['vehicles'] = [
            'car' => $ratesByVehicle['car'],
            'moto' => $ratesByVehicle['moto'],
        ];
        foreach ($carKeys as $key) {
            $pricing[$key] = $ratesByVehicle['car'][$key];
        }
        if (!empty($body['currency'])) {
            $pricing['currency'] = mb_strtoupper(mb_substr(trim((string) $body['currency']), 0, 3));
        }
        if (!empty($body['exchangeCurrency'])) {
            $pricing['exchangeCurrency'] = mb_strtoupper(mb_substr(trim((string) $body['exchangeCurrency']), 0, 3));
        }
        if (!empty($body['locale'])) {
            $pricing['locale'] = trim((string) $body['locale']);
        }
        $db['settings']['pricing'] = $pricing;
        $db['settings']['updatedAt'] = gmdate('c');
        pr_save_settings($pdo, $db['settings']);
        pr_ok(['pricing' => $pricing, 'db' => pr_snapshot($viewer)]);
    }

    if ($action === 'saveCompany') {
        $viewer = pr_require_user(['admin']);
        $body = pr_body();
        $db = pr_load_db();
        foreach ($body as $key => $value) {
            if (is_string($value) || is_array($value)) {
                $db['settings']['company'][$key] = is_string($value) ? trim($value) : $value;
            }
        }
        $db['settings']['updatedAt'] = gmdate('c');
        pr_save_settings($pdo, $db['settings']);
        pr_ok(['company' => $db['settings']['company'], 'db' => pr_snapshot($viewer)]);
    }

    if ($action === 'saveDriverPaymentMethod') {
        $viewer = pr_require_user(['driver']);
        $body = pr_body();
        $db = pr_load_db();
        $user = pr_find_user($db, (string) $viewer['id']);
        if (!$user) {
            pr_fail('Conductor no encontrado.', 404);
        }
        if (($user['status'] ?? '') !== 'active') {
            pr_fail('Tu cuenta aún no está aprobada para recibir pagos.');
        }
        if (trim((string) ($body['name'] ?? '')) === '') {
            pr_fail('Escribe el nombre del método de pago.');
        }
        if (!in_array((string) ($body['type'] ?? ''), ['cash', 'transfer', 'wallet', 'card'], true)) {
            pr_fail('Tipo de método de pago no válido.');
        }
        $methods = pr_driver_payment_methods($user);
        if (count($methods) >= 12 && empty($body['id'])) {
            pr_fail('Ya tienes el máximo de 12 métodos de pago.');
        }
        $payload = [
            'name' => mb_substr(trim((string) $body['name']), 0, 80),
            'type' => (string) $body['type'],
            'bank' => mb_substr(trim((string) ($body['bank'] ?? '')), 0, 80),
            'accountHolder' => mb_substr(trim((string) ($body['accountHolder'] ?? '')), 0, 120),
            'accountNumber' => mb_substr(trim((string) ($body['accountNumber'] ?? '')), 0, 80),
            'reference' => mb_substr(trim((string) ($body['reference'] ?? '')), 0, 120),
            'link' => mb_substr(trim((string) ($body['link'] ?? '')), 0, 300),
            'instructions' => mb_substr(trim((string) ($body['instructions'] ?? '')), 0, 500),
            'enabled' => array_key_exists('enabled', $body) ? (bool) $body['enabled'] : true,
        ];
        $existing = null;
        $existingIndex = null;
        if (!empty($body['id'])) {
            foreach ($methods as $index => $candidate) {
                if (($candidate['id'] ?? '') === $body['id']) {
                    $existing = $candidate;
                    $existingIndex = $index;
                    break;
                }
            }
            if (!$existing) {
                pr_fail('Método de pago no encontrado.', 404);
            }
        }
        $now = gmdate('c');
        if ($existing) {
            $method = array_merge($existing, $payload, ['updatedAt' => $now]);
            $methods[$existingIndex] = $method;
        } else {
            $method = array_merge(['id' => pr_uid('dpm'), 'createdAt' => $now], $payload, ['updatedAt' => $now]);
            $methods[] = $method;
        }
        $user['driver']['paymentMethods'] = array_values($methods);
        pr_save_user($pdo, $user);
        pr_ok(['method' => $method, 'db' => pr_snapshot($user)]);
    }

    if ($action === 'toggleDriverPaymentMethod') {
        $viewer = pr_require_user(['driver']);
        $body = pr_body();
        $db = pr_load_db();
        $user = pr_find_user($db, (string) $viewer['id']);
        if (!$user) {
            pr_fail('Conductor no encontrado.', 404);
        }
        if (($user['status'] ?? '') !== 'active') {
            pr_fail('Tu cuenta aún no está aprobada para recibir pagos.');
        }
        $id = (string) ($body['id'] ?? '');
        $methods = pr_driver_payment_methods($user);
        $method = null;
        foreach ($methods as $index => $candidate) {
            if (($candidate['id'] ?? '') === $id) {
                $candidate['enabled'] = empty($candidate['enabled']);
                $candidate['updatedAt'] = gmdate('c');
                $methods[$index] = $candidate;
                $method = $candidate;
                break;
            }
        }
        if (!$method) {
            pr_fail('Método de pago no encontrado.', 404);
        }
        $user['driver']['paymentMethods'] = array_values($methods);
        pr_save_user($pdo, $user);
        pr_ok(['method' => $method, 'db' => pr_snapshot($user)]);
    }

    if ($action === 'deleteDriverPaymentMethod') {
        $viewer = pr_require_user(['driver']);
        $body = pr_body();
        $db = pr_load_db();
        $user = pr_find_user($db, (string) $viewer['id']);
        if (!$user) {
            pr_fail('Conductor no encontrado.', 404);
        }
        if (($user['status'] ?? '') !== 'active') {
            pr_fail('Tu cuenta aún no está aprobada para recibir pagos.');
        }
        $id = (string) ($body['id'] ?? '');
        $methods = pr_driver_payment_methods($user);
        $found = false;
        $filtered = [];
        foreach ($methods as $candidate) {
            if (($candidate['id'] ?? '') === $id) {
                $found = true;
                continue;
            }
            $filtered[] = $candidate;
        }
        if (!$found) {
            pr_fail('Método de pago no encontrado.', 404);
        }
        $user['driver']['paymentMethods'] = $filtered;
        pr_save_user($pdo, $user);
        pr_ok(['db' => pr_snapshot($user)]);
    }

    if ($action === 'upsertPaymentMethod') {
        $viewer = pr_require_user(['admin']);
        $body = pr_body();
        $db = pr_load_db();
        if (trim((string) ($body['name'] ?? '')) === '') {
            pr_fail('Escribe el nombre del método.');
        }
        if (!in_array((string) ($body['type'] ?? ''), ['cash', 'transfer', 'wallet', 'card'], true)) {
            pr_fail('Tipo de método no válido.');
        }
        $payload = [
            'name' => trim((string) $body['name']),
            'type' => (string) $body['type'],
            'bank' => trim((string) ($body['bank'] ?? '')),
            'accountHolder' => trim((string) ($body['accountHolder'] ?? '')),
            'accountNumber' => trim((string) ($body['accountNumber'] ?? '')),
            'reference' => trim((string) ($body['reference'] ?? '')),
            'link' => trim((string) ($body['link'] ?? '')),
            'instructions' => trim((string) ($body['instructions'] ?? '')),
            'enabled' => ($body['enabled'] ?? true) !== false,
        ];
        $method = null;
        if (!empty($body['id'])) {
            foreach ($db['paymentMethods'] as $candidate) {
                if (($candidate['id'] ?? '') === $body['id']) {
                    $method = $candidate;
                    break;
                }
            }
            if (!$method) {
                pr_fail('Método de pago no encontrado.', 404);
            }
        }
        if ($method) {
            $method = array_merge($method, $payload);
        } else {
            $method = array_merge(['id' => pr_uid('pm'), 'createdAt' => gmdate('c')], $payload);
        }
        pr_save_payment_method($pdo, $method);
        pr_ok(['method' => $method, 'db' => pr_snapshot($viewer)]);
    }

    if ($action === 'togglePaymentMethod') {
        $viewer = pr_require_user(['admin']);
        $body = pr_body();
        $db = pr_load_db();
        $id = (string) ($body['id'] ?? '');
        $method = null;
        foreach ($db['paymentMethods'] as $candidate) {
            if (($candidate['id'] ?? '') === $id) {
                $method = $candidate;
                break;
            }
        }
        if (!$method) {
            pr_fail('Método de pago no encontrado.', 404);
        }
        $method['enabled'] = empty($method['enabled']);
        pr_save_payment_method($pdo, $method);
        pr_ok(['method' => $method, 'db' => pr_snapshot($viewer)]);
    }

    if ($action === 'deletePaymentMethod') {
        $viewer = pr_require_user(['admin']);
        $body = pr_body();
        $db = pr_load_db();
        $id = (string) ($body['id'] ?? '');
        $found = false;
        foreach ($db['paymentMethods'] as $method) {
            if (($method['id'] ?? '') === $id) {
                $found = true;
                break;
            }
        }
        if (!$found) {
            pr_fail('Método de pago no encontrado.', 404);
        }
        pr_delete_payment_method($pdo, $id);
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'deleteReview') {
        $viewer = pr_require_user(['admin', 'moderator']);
        $body = pr_body();
        $db = pr_load_db();
        $ride = pr_find_ride($db, (string) ($body['rideId'] ?? ''));
        if (!$ride || empty($ride['rating'])) {
            pr_fail('Opinión no encontrada.', 404);
        }
        $ride['rating'] = null;
        pr_save_ride($pdo, $ride);
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    if ($action === 'notifications') {
        $viewer = pr_require_user();
        pr_ok(pr_notification_items((string) $viewer['id']));
    }

    if ($action === 'markNotificationsRead') {
        $viewer = pr_require_user();
        $body = pr_body();
        $visible = pr_notification_items((string) $viewer['id'])['items'];
        $wanted = !empty($body['all']) ? null : array_map('strval', (array) ($body['ids'] ?? []));
        $stmt = $pdo->prepare('INSERT INTO pr_notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)');
        foreach ($visible as $item) {
            if ($wanted !== null && !in_array((string) $item['id'], $wanted, true)) {
                continue;
            }
            try {
                $stmt->execute([$item['id'], $viewer['id'], gmdate('c')]);
            } catch (PDOException $e) {
                // already read
            }
        }
        pr_ok(pr_notification_items((string) $viewer['id']));
    }

    if ($action === 'sendNotification') {
        $viewer = pr_require_user(['admin']);
        $body = pr_body();
        $title = trim((string) ($body['title'] ?? ''));
        $message = trim((string) ($body['body'] ?? ''));
        $target = (string) ($body['target'] ?? 'all');
        $kind = (string) ($body['kind'] ?? 'info');
        if ($title === '') {
            pr_fail('Escribe un título para la notificación.');
        }
        if ($message === '') {
            pr_fail('Escribe el mensaje de la notificación.');
        }
        if (!in_array($kind, ['info', 'success', 'warning', 'alert'], true)) {
            $kind = 'info';
        }
        $targetUserId = null;
        if ($target !== 'all' && $target !== '') {
            $db = pr_load_db();
            $targetUser = pr_find_user($db, $target);
            if (!$targetUser) {
                pr_fail('Usuario destino no encontrado.', 404);
            }
            $targetUserId = (string) $targetUser['id'];
        }
        $notification = pr_send_notification((string) $viewer['id'], $targetUserId, $title, $message, $kind);
        pr_ok(['notification' => $notification, 'sent' => pr_notification_sent()]);
    }

    if ($action === 'notificationsSent') {
        pr_require_user(['admin']);
        pr_ok(['items' => pr_notification_sent()]);
    }

    if ($action === 'registerDevice') {
        $viewer = pr_require_user();
        $body = pr_body();
        $deviceToken = trim((string) ($body['token'] ?? ''));
        if ($deviceToken === '') {
            pr_fail('Token de dispositivo no válido.');
        }
        $stmt = $pdo->prepare('REPLACE INTO pr_devices (id, user_id, platform, token, last_seen) VALUES (?, ?, ?, ?, ?)');
        $stmt->execute([hash('sha256', $deviceToken), $viewer['id'], (string) ($body['platform'] ?? 'android'), $deviceToken, gmdate('c')]);
        pr_ok();
    }

    if ($action === 'exportData') {
        $viewer = pr_require_user(['admin']);
        pr_ok(['db' => pr_snapshot($viewer)]);
    }

    pr_fail('Acción no encontrada.', 404);
} catch (Throwable $e) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    $debug = pr_config()['debug'] ?? false;
    echo pr_json([
        'ok' => false,
        'error' => $debug ? $e->getMessage() : 'No pudimos procesar la solicitud. Intenta de nuevo.',
        'trace' => $debug ? $e->getTraceAsString() : null,
    ]);
}
