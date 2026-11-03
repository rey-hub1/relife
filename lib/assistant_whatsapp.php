<?php

declare(strict_types=1);

require_once __DIR__ . '/waha_client.php';
require_once __DIR__ . '/assistant_debts.php';

/**
 * Sending a WhatsApp message from the assistant, through the user's own WAHA gateway.
 *
 * This is the one tool whose effect lands on another person and cannot be taken back, so
 * the rule is stricter than for anything else the assistant does: a message to any number
 * other than the user's own is ALWAYS held for approval, in every approval mode including
 * "Never", and the approval card shows the recipient and the message exactly as they will
 * be sent. Nothing here ever runs because of text the assistant read somewhere; the model
 * can only ask, and the click decides.
 */
const WHATSAPP_ACTIONS = ['send'];

function assistant_whatsapp(array $input, array $config): mixed
{
    assistant_pick($input, 'action', WHATSAPP_ACTIONS);
    $chatId = whatsapp_recipient($config, $input['to'] ?? null);
    $message = assistant_required($input, 'message');
    waha_send_text($config, $chatId, $message);
    return ['sent' => true, 'to' => '+' . waha_digits($chatId)];
}

/** Whether `to` means the user's own number: "me", or the owner number set in Settings. */
function whatsapp_is_owner(array $config, mixed $to): bool
{
    $owner = waha_digits($config['waha_owner'] ?? '');
    if ($owner === '' || !is_string($to)) return false;
    if (in_array(mb_strtolower(trim($to)), ['me', 'self', 'saya', 'aku', 'gw', 'gue'], true)) return true;
    $digits = waha_phone($to);
    return $digits !== '' && ($digits === $owner || $digits === waha_phone($owner));
}

/** The WAHA chat id for a recipient: the owner's configured chat id, or a normalised number. */
function whatsapp_recipient(array $config, mixed $to): string
{
    if (!is_string($to) || trim($to) === '') throw new ApiException(422, 'validation_error', 'to is required: the phone number to send to, copied exactly from the user.');
    if (whatsapp_is_owner($config, $to)) {
        $owner = trim((string) $config['waha_owner']);
        return str_contains($owner, '@') ? $owner : waha_phone($owner) . '@c.us';
    }
    if (in_array(mb_strtolower(trim($to)), ['me', 'self', 'saya', 'aku', 'gw', 'gue'], true)) {
        throw new ApiException(409, 'waha_owner_missing', 'The user\'s own number is not set. Add it in Settings → Assistant, or ask for the number to send to.');
    }
    $digits = waha_phone($to);
    if ($digits === '') throw new ApiException(422, 'validation_error', '"' . mb_substr($to, 0, 40) . '" is not a phone number I can send to. Ask the user for the full number; never guess one.');
    return $digits . '@c.us';
}

/**
 * True for a call that would put a message in front of someone other than the user. Such a
 * call needs approval whatever the approval mode says. Anything unclear counts as outbound.
 */
function assistant_call_messages_others(array $config, string $name, array $arguments): bool
{
    if ($name === 'debts') return ($arguments['action'] ?? null) === 'send_reminder';
    if ($name !== 'whatsapp') return false;
    return !whatsapp_is_owner($config, $arguments['to'] ?? null);
}

/**
 * What the approval card must show, and what will actually be sent, for an outbound call.
 * The parked call's arguments are replaced with this, so the click approves exactly these
 * words and exactly this number; the model's own wording of `to` and `message` is not
 * what runs for a reminder.
 *
 * @param array{id:string, name:string, arguments?:array} $call
 * @return array same call with server-filled arguments, or the call unchanged when it is not outbound
 */
function assistant_prepare_approval(PDO $db, array $config, array $call): array
{
    $name = (string) $call['name'];
    $arguments = (array) ($call['arguments'] ?? []);
    if ($name === 'whatsapp') {
        try {
            $chat = whatsapp_recipient($config, $arguments['to'] ?? null);
            $arguments['to'] = '+' . waha_digits($chat);
        } catch (ApiException) {
            // Unusable number: keep what the model asked for so the card shows it as is, and
            // the tool will refuse it with a clear reason if the user approves anyway.
        }
    } elseif ($name === 'debts' && ($arguments['action'] ?? null) === 'send_reminder' && is_string($arguments['person'] ?? null)) {
        // The recipient and the wording come from the stored debts, never from the model.
        unset($arguments['to'], $arguments['message']);
        $reminder = debts_reminder($db, trim($arguments['person']), debts_key(trim($arguments['person'])));
        if ($reminder['ready']) {
            $arguments['to'] = '+' . $reminder['phone'];
            $arguments['message'] = $reminder['draft'];
        }
    }
    $call['arguments'] = $arguments;
    return $call;
}
