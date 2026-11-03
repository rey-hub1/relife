<?php
declare(strict_types=1);
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/lib/films_secret.php';
life_os_require_auth();
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'GET') { http_response_code(405); echo json_encode(['error'=>'Method not allowed']); exit; }
$query = trim((string) ($_GET['q'] ?? ''));
$id = (string) ($_GET['id'] ?? '');
if ($id !== '' ? !preg_match('/^[1-9][0-9]{0,9}$/D', $id) : ($query === '' || mb_strlen($query) > 150)) { http_response_code(400); echo json_encode(['error'=>'Masukkan judul atau ID film yang valid.']); exit; }
try { $key = films_secret(life_os_db()); } catch (Throwable $error) { http_response_code(503); echo json_encode(['error'=>'Pengaturan TMDB tidak tersedia.']); exit; }
if ($key === '') { http_response_code(503); echo json_encode(['error'=>'API key TMDB belum disetel di server. Film tetap bisa ditambahkan secara manual.']); exit; }
session_write_close();
if (!function_exists('curl_init')) { http_response_code(503); echo json_encode(['error'=>'cURL belum tersedia di server.']); exit; }
$path = $id !== '' ? '/movie/' . $id : '/search/movie';
$params = $id !== '' ? ['api_key'=>$key] : ['api_key'=>$key, 'query'=>$query, 'include_adult'=>'false'];
$handle = curl_init('https://api.themoviedb.org/3' . $path . '?' . http_build_query($params));
curl_setopt_array($handle, [CURLOPT_RETURNTRANSFER=>true, CURLOPT_CONNECTTIMEOUT=>5, CURLOPT_TIMEOUT=>12, CURLOPT_FOLLOWLOCATION=>false]);
$body = curl_exec($handle); $status = curl_getinfo($handle, CURLINFO_RESPONSE_CODE); curl_close($handle);
$data = is_string($body) ? json_decode($body, true) : null;
if ($status !== 200 || !is_array($data)) { http_response_code(502); echo json_encode(['error'=>'Pencarian TMDB gagal. Periksa key dan koneksi server.']); exit; }
function films_normalize(array $film): array {
    $image = static fn ($value) => is_string($value) && preg_match('~^/[a-zA-Z0-9_-]+\.(jpg|png)$~D', $value) ? $value : null;
    $genres = is_array($film['genres'] ?? null) ? array_column($film['genres'], 'id') : ($film['genre_ids'] ?? []);
    return ['id'=>(int)($film['id'] ?? 0), 'title'=>(string)($film['title'] ?? ''), 'year'=>substr((string)($film['release_date'] ?? ''), 0, 4), 'releaseDate'=>(string)($film['release_date'] ?? ''), 'poster'=>$image($film['poster_path'] ?? null), 'backdrop'=>$image($film['backdrop_path'] ?? null), 'overview'=>(string)($film['overview'] ?? ''), 'genreIds'=>is_array($genres) ? array_values(array_filter($genres, 'is_int')) : [], 'voteAverage'=>is_numeric($film['vote_average'] ?? null) ? (float)$film['vote_average'] : null, 'voteCount'=>(int)($film['vote_count'] ?? 0)];
}
if ($id !== '') {
    if (!is_numeric($data['id'] ?? null) || !is_string($data['title'] ?? null)) { http_response_code(502); echo json_encode(['error'=>'Detail film tidak tersedia.']); exit; }
    echo json_encode(['film'=>films_normalize($data)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit;
}
if (!is_array($data['results'] ?? null)) { http_response_code(502); echo json_encode(['error'=>'Pencarian TMDB gagal.']); exit; }
$results = [];
foreach (array_slice($data['results'], 0, 20) as $film) {
    if (!is_numeric($film['id'] ?? null) || !is_string($film['title'] ?? null)) continue;
    $results[] = films_normalize($film);
}
echo json_encode(['results'=>$results], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
