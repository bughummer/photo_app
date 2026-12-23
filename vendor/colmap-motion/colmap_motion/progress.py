"""Optional structured progress, compatible with ordinary string log callbacks."""


def progress(log, message, **fields):
    emit = getattr(log, "progress", None)
    if emit is None:
        log(message)
    else:
        emit(message, **fields)
