document.addEventListener('DOMContentLoaded', () => {
    // --- ELEMENTOS DEL DOM ---
    const loginForm = document.getElementById('login-form');
    const passwordInput = document.getElementById('password-input');
    const errorMessage = document.getElementById('error-message');
    const loginContainer = document.getElementById('login-container');
    const libraryContainer = document.getElementById('library-container');

    // --- CONTRASEÑA CORRECTA ---
    // ¡Cambia esta contraseña por una más segura!
    const CORRECT_PASSWORD = 'frank';

    // --- LÓGICA DEL FORMULARIO ---
    loginForm.addEventListener('submit', (event) => {
        event.preventDefault(); // Evitar que la página se recargue

        const enteredPassword = passwordInput.value;

        // Limpiar errores previos
        passwordInput.classList.remove('error');
        errorMessage.textContent = '';

        // Comprobar la contraseña
        if (enteredPassword === CORRECT_PASSWORD) {
            // Contraseña correcta: mostrar la biblioteca
            console.log('Acceso concedido');
            
            loginContainer.classList.remove('visible-section');
            loginContainer.classList.add('hidden-section');
            
            // Esperar a que la animación de salida termine para mostrar el nuevo contenido
            setTimeout(() => {
                loginContainer.style.display = 'none'; // Ocultar completamente para no interferir
                libraryContainer.style.display = 'block';
                
                // Forzar un reflow para que la animación de entrada funcione
                requestAnimationFrame(() => {
                    libraryContainer.classList.remove('hidden-section');
                    libraryContainer.classList.add('visible-section');
                });

            }, 500); // 500ms, igual que la duración de la transición en CSS

        } else {
            // Contraseña incorrecta: mostrar error
            console.log('Acceso denegado');
            passwordInput.classList.add('error');
            errorMessage.textContent = 'Contraseña incorrecta. Inténtalo de nuevo.';
            
            // Limpiar el campo después de un momento
            setTimeout(() => {
                passwordInput.value = '';
                passwordInput.classList.remove('error');
                errorMessage.textContent = '';
            }, 2000);
        }
    });
});