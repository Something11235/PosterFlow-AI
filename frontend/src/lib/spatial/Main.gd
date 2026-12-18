extends Node2D
# PosterFlow / 20 × 12. Positions are in tiles, textures in pixels.
const SKY := preload("res://sky.png")
const ATLAS := preload("res://atlas.png")
const TILE := 60.0
const BODY := Vector2(0.295, 0.395)
var game: Dictionary
var mode: String
var cells: String
var state := "ready"
var spawn: Vector2
var actor: Vector2
var velocity: Vector2
var facing := 1.0
var jumps := 0
var lives: int
var remaining: float
var collected: int
var target: int
var blink := 0.0
var gate_hint := 0.0
var action := false
var paddle := 10.0
var ball: Vector2
var ball_velocity: Vector2
var sounds := {}
var muted := false

func _ready() -> void:
    game = JSON.parse_string(FileAccess.get_file_as_string("res://game.json"))
    mode = game.mode
    DisplayServer.window_set_title(game.title)
    for cue in ["music", "jump", "launch", "coin", "bounce", "ouch", "won", "lost"]:
        var path := "res://audio/%s.wav" % cue
        if not ResourceLoader.exists(path):
            continue
        var clip := load(path) as AudioStreamWAV
        if cue == "music":
            clip.loop_mode = AudioStreamWAV.LOOP_FORWARD
            clip.loop_end = roundi(clip.get_length() * clip.mix_rate)
        var player := AudioStreamPlayer.new()
        player.stream = clip
        add_child(player)
        sounds[cue] = player
    reset()

func play_cue(cue: String) -> void:
    if not muted and sounds.has(cue):
        sounds[cue].play()

func sync_audio() -> void:
    for cue in sounds:
        var player: AudioStreamPlayer = sounds[cue]
        if cue != "music" or state not in ["playing", "paused"]:
            player.stop()
        elif muted or state == "paused":
            player.stream_paused = true
        else:
            player.stream_paused = false
            if not player.playing:
                player.play()

func change_state(next: String) -> void:
    if state == next:
        return
    state = next
    sync_audio()
    if state in ["won", "lost"]:
        play_cue(state)

func reset() -> void:
    cells = "".join(PackedStringArray(game.map))
    assert(cells.length() == 240, "Use 12 rows of 20 tiles")
    var start := maxi(0, cells.find("P"))
    spawn = Vector2(start % 20, floori(start / 20.0)) + Vector2(0.5, 0.5)
    target = 240 - cells.count(".") if mode == "breaker" else cells.count("*")
    collected = 0
    remaining = game.seconds
    lives = int(game.lives)
    blink = 0.0
    gate_hint = 0.0
    paddle = 10.0
    facing = 1.0
    change_state("ready")
    respawn()
    queue_redraw()

func respawn() -> void:
    action = false
    actor = spawn
    jumps = 0
    velocity = Vector2.ZERO
    ball = Vector2(paddle, 10.32)
    ball_velocity = Vector2.ZERO

func lose_life() -> void:
    lives -= 1
    if lives <= 0:
        change_state("lost")
    else:
        play_cue("ouch")
        respawn()
        blink = 1.15

func _input(event: InputEvent) -> void:
    if event is InputEventMouseMotion and mode == "breaker":
        paddle = clampf(event.position.x / TILE, 1.7, 18.3)
    var click: bool = event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT
    if not click and not (event is InputEventKey and event.pressed and not event.echo):
        return
    var code: int = KEY_SPACE if click else event.keycode
    if code == KEY_M:
        muted = not muted
        sync_audio()
        queue_redraw()
        return
    if code == KEY_R:
        reset()
        return
    if code == KEY_P or code == KEY_ESCAPE:
        if state == "playing":
            change_state("paused")
        elif state == "paused":
            change_state("playing")
        queue_redraw()
        return
    if code not in [KEY_SPACE, KEY_ENTER, KEY_LEFT, KEY_RIGHT, KEY_UP, KEY_DOWN, KEY_A, KEY_S, KEY_D, KEY_W]:
        return
    if state in ["lost", "won"]:
        reset()
    change_state("playing")
    if code == KEY_SPACE or (mode == "platform" and code in [KEY_W, KEY_UP]):
        action = true

func _notification(what: int) -> void:
    if what == NOTIFICATION_APPLICATION_FOCUS_OUT and state == "playing":
        change_state("paused")
        queue_redraw()

func _physics_process(dt: float) -> void:
    if state != "playing":
        return
    remaining = maxf(0.0, remaining - dt)
    blink = maxf(0.0, blink - dt)
    gate_hint = maxf(0.0, gate_hint - dt)
    var dx := int(Input.is_key_pressed(KEY_RIGHT) or Input.is_key_pressed(KEY_D)) - int(Input.is_key_pressed(KEY_LEFT) or Input.is_key_pressed(KEY_A))
    var dy := int(Input.is_key_pressed(KEY_DOWN) or Input.is_key_pressed(KEY_S)) - int(Input.is_key_pressed(KEY_UP) or Input.is_key_pressed(KEY_W))
    if remaining == 0:
        change_state("lost")
    elif mode == "breaker":
        step_ball(dt, dx)
    else:
        walk(dt * float(game.speed), Vector2(dx, dy))
    action = false
    queue_redraw()

func cell(x: int, y: int) -> String:
    return cells[y * 20 + x] if x >= 0 and x < 20 and y >= 0 and y < 12 else "."

func walk(dt: float, direction: Vector2) -> void:
    velocity.x = direction.x * 5.45
    if direction.x != 0:
        facing = signf(direction.x)
    if mode == "maze":
        velocity = direction.normalized() * 5.45
    else:
        if action and jumps < 2:
            play_cue("jump")
            jumps += 1
            velocity.y = -12.6
        velocity.y = minf(17.0, velocity.y + 32 * dt)
    for axis in [0, 1]:
        actor[axis] += velocity[axis] * dt
        actor.x = clampf(actor.x, BODY.x, 20 - BODY.x)
        actor.y = clampf(actor.y, BODY.y, 12 - BODY.y if mode == "maze" else 15.0)
        if actor.y == BODY.y:
            velocity.y = maxf(0.0, velocity.y)
        var near := (actor - BODY + Vector2(0.00001, 0.00001)).floor()
        var far := (actor + BODY - Vector2(0.00001, 0.00001)).floor()
        for y in range(int(near.y), int(far.y) + 1):
            for x in range(int(near.x), int(far.x) + 1):
                if cell(x, y) != "#" or velocity[axis] == 0:
                    continue
                var edge: int = x if axis == 0 else y
                if velocity[axis] > 0:
                    actor[axis] = edge - BODY[axis]
                    if axis == 1:
                        jumps = 0
                else:
                    actor[axis] = edge + 1 + BODY[axis]
                velocity[axis] = 0
    if actor.y > 12.5:
        lose_life()
        return
    for y in range(floori(actor.y - 0.39), floori(actor.y + 0.39) + 1):
        for x in range(floori(actor.x - 0.31), floori(actor.x + 0.31) + 1):
            var d := (actor - Vector2(x + 0.5, y + 0.5)).abs()
            var item := cell(x, y)
            if item == "^" and blink == 0 and d.x < 0.56 and actor.y > y + 0.10:
                lose_life()
                return
            if item == "*" and d.x < 0.58 and d.y < 0.71:
                cells[y * 20 + x] = "."
                collected += 1
                play_cue("coin")
            if item == "E" and d.x < 0.52 and d.y < 0.68:
                if collected == target:
                    change_state("won")
                else:
                    gate_hint = 1.4

func step_ball(dt: float, direction: int) -> void:
    var speed: float = 8.8 * game.speed
    paddle = clampf(paddle + direction * 14 * dt, 1.7, 18.3)
    if ball_velocity.y == 0:
        ball.x = paddle
        if not action:
            return
        play_cue("launch")
        ball_velocity = Vector2(0.44, -sqrt(1.0 - 0.44 * 0.44)) * speed
    var old_x := ball.x
    ball += ball_velocity * dt
    if ball.x < 0.2 or ball.x > 19.8:
        play_cue("bounce")
        ball.x = clampf(ball.x, 0.2, 19.8)
        ball_velocity.x *= -1
    if ball.y < 0.2:
        play_cue("bounce")
        ball.y = 0.2
        ball_velocity.y = absf(ball_velocity.y)
    if ball_velocity.y > 0 and ball.y >= 10.45 and ball.y < 10.85 and absf(ball.x - paddle) < 1.85:
        play_cue("bounce")
        ball.y = 10.44
        var angle := (ball.x - paddle) * 0.59
        if absf(angle) < 0.06:
            angle = 0.06 if ball_velocity.x >= 0 else -0.06
        ball_velocity = Vector2.UP.rotated(angle) * speed
    if ball.y > 12.25:
        lose_life()
        return
    for y in range(floori(ball.y - 0.2), floori(ball.y + 0.2) + 1):
        for x in range(floori(ball.x - 0.2), floori(ball.x + 0.2) + 1):
            if cell(x, y) == ".":
                continue
            cells[y * 20 + x] = "."
            collected += 1
            play_cue("coin")
            if old_x + 0.2 <= x or old_x - 0.2 >= x + 1:
                ball_velocity.x *= -1
            else:
                ball_velocity.y *= -1
            if collected == target:
                change_state("won")
            return

func tile(id: int, pos: Vector2, size := Vector2(60, 60)) -> void:
    var region := Rect2(Vector2(id % 6, floori(id / 6.0)) * TILE, Vector2(TILE, TILE))
    draw_texture_rect_region(ATLAS, Rect2(pos, size), region)

func _draw() -> void:
    if cells.is_empty():
        return
    draw_rect(Rect2(0, 0, 1200, 780), Color("#101c32"))
    var hint := "WASD / Arrows    Space: Jump    P: Pause    R: Reset"
    if mode == "breaker":
        hint = "Mouse / Arrows    Space: Launch    P: Pause    R: Reset"
    elif mode == "maze":
        hint = "WASD / Arrows    P: Pause    R: Reset"
    if gate_hint > 0:
        hint = "Collect all crystals to open the gate"
    if not sounds.is_empty():
        hint += "    M: Unmute" if muted else "    M: Mute"
    var score := "HP %d     %d / %d     %d s" % [lives, collected, target, ceili(remaining)]
    draw_string(ThemeDB.fallback_font, Vector2(23, 39), hint, HORIZONTAL_ALIGNMENT_LEFT, 840, 22)
    draw_string(ThemeDB.fallback_font, Vector2(854, 39), score, HORIZONTAL_ALIGNMENT_RIGHT, 320, 24, Color("#ffdc89"))
    draw_set_transform(Vector2(0, 60))
    draw_texture(SKY, Vector2.ZERO)
    for i in range(240):
        var x := i % 20
        var y := floori(i / 20.0)
        var pos := Vector2(x, y) * TILE
        var ch := cells[i]
        if ch == "#":
            var mask := int(cell(x, y-1) == "#") + 2 * int(cell(x-1, y) == "#") + 4 * int(cell(x, y+1) == "#") + 8 * int(cell(x+1, y) == "#")
            tile(mask, pos)
        elif ch == "*":
            tile(16, pos + Vector2(0, sin(i + (float(game.seconds) - remaining) * 3) * 4))
        elif ch == "^":
            tile(17, pos)
        elif ch == "E":
            tile(19 if collected == target else 18, pos)
        elif ch in ["1", "2", "3", "4"]:
            tile(19 + int(ch), pos)
    var sprite: int = {"fox":26, "robot":28, "bunny":30}[game.hero]
    if mode == "breaker":
        tile(25, Vector2(paddle * TILE - 102, 632), Vector2(204, 60))
        tile(sprite, Vector2(paddle * TILE - 27, 653), Vector2(54, 54))
        tile(24, ball * TILE - Vector2(30, 30))
    elif blink <= 0 or int(blink * 12) % 2 == 0:
        draw_set_transform(actor * TILE + Vector2(0, 60), 0.0, Vector2(facing, 1.0))
        if velocity.length() > 0.05:
            sprite += int(remaining * 9) % 2
        tile(sprite, Vector2(-30, -30))
    if state != "playing":
        draw_set_transform(Vector2.ZERO)
        var message: String = {"won":"Stage clear!", "lost":"Try again", "paused":"Paused", "ready":"Press Enter to play"}[state]
        draw_rect(Rect2(368, 373, 464, 72), Color("#0f1736c8"))
        draw_string(ThemeDB.fallback_font, Vector2(368, 421), message, HORIZONTAL_ALIGNMENT_CENTER, 464, 34)
