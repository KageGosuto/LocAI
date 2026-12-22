class_name Chime
extends AudioStreamPlayer
## Makes a soft bell sound out of numbers, so the game needs no sound files.


func ring(pitch: float) -> void:
	var rate := 22050
	var data := PackedByteArray()
	data.resize(rate * 2)
	for i in rate:
		var t := float(i) / rate
		var wave := sin(TAU * pitch * t) + 0.4 * sin(TAU * pitch * 2.76 * t) * exp(-6.0 * t)
		data.encode_s16(i * 2, int(wave * exp(-4.0 * t) * 9000.0))
	var sound := AudioStreamWAV.new()
	sound.format = AudioStreamWAV.FORMAT_16_BITS
	sound.mix_rate = rate
	sound.data = data
	stream = sound
	play()
