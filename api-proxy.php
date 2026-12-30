<?php
/* ЕРРИГ ШОУ — прокси к API для сайта на поддомене (Beget).
   Запросы /api/... уходят на сервер приложения, клиент видит только домен сайта. */

header('Cache-Control: no-store');

$TARGET = 'https://site-o846.freemilk.app';
$PUBLIC_BASE = 'https://podderzhka.xn----etbfm6aia2a7b.xn--p1ai';

if (isset($_SERVER['REQUEST_METHOD']) && $_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
  http_response_code(204);
  exit;
}

$uri = isset($_SERVER['REQUEST_URI']) ? $_SERVER['REQUEST_URI'] : '/';
$method = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : 'GET';

$headers = array();
$headers[] = 'X-Public-Base: ' . $PUBLIC_BASE;
if (!empty($_SERVER['REMOTE_ADDR'])) {
  $headers[] = 'X-Forwarded-For: ' . $_SERVER['REMOTE_ADDR'];
}
$accept = isset($_SERVER['HTTP_ACCEPT']) && $_SERVER['HTTP_ACCEPT'] !== '' ? $_SERVER['HTTP_ACCEPT'] : 'application/json';
$headers[] = 'Accept: ' . $accept;
if (!empty($_SERVER['CONTENT_TYPE'])) {
  $headers[] = 'Content-Type: ' . $_SERVER['CONTENT_TYPE'];
}
if (!empty($_SERVER['HTTP_X_ADMIN_TOKEN'])) {
  $headers[] = 'X-Admin-Token: ' . $_SERVER['HTTP_X_ADMIN_TOKEN'];
}
if (!empty($_SERVER['HTTP_X_DONOR_TOKEN'])) {
  $headers[] = 'X-Donor-Token: ' . $_SERVER['HTTP_X_DONOR_TOKEN'];
}

$body = file_get_contents('php://input');

$ch = curl_init($TARGET . $uri);
curl_setopt($ch, CURLOPT_CUSTOMREQUEST, $method);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_HEADER, true);
curl_setopt($ch, CURLOPT_HTTPHEADER, $headers);
curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
curl_setopt($ch, CURLOPT_TIMEOUT, 60);
curl_setopt($ch, CURLOPT_CONNECTTIMEOUT, 10);
if ($body !== '' && $body !== false) {
  curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
}
$response = curl_exec($ch);
if ($response === false) {
  http_response_code(502);
  header('Content-Type: application/json; charset=utf-8');
  echo json_encode(array('error' => 'Сервер временно недоступен, попробуйте ещё раз'));
  exit;
}
$headerSize = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$rawHeaders = substr($response, 0, $headerSize);
$responseBody = substr($response, $headerSize);
curl_close($ch);

http_response_code($status);
$pass = array('content-type', 'content-disposition', 'cache-control', 'retry-after');
foreach (explode("\r\n", $rawHeaders) as $line) {
  $sep = strpos($line, ':');
  if ($sep === false) {
    continue;
  }
  $name = strtolower(trim(substr($line, 0, $sep)));
  $value = trim(substr($line, $sep + 1));
  if (in_array($name, $pass, true)) {
    header($name . ': ' . $value);
  }
}
echo $responseBody;
